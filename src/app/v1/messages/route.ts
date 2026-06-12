// Anthropic-compatible endpoint: POST /v1/messages
//
// Drop-in for the Anthropic SDK + Claude CLI. Users point any Anthropic
// client at this URL with an ach_* key (via x-api-key header) and we serve
// council answers in Anthropic's wire format.
//
// We translate:
//   * Request: Anthropic body (messages + system + max_tokens + stream)
//     → council ChatMessage[] + override.
//   * Response: council stream → Anthropic SSE event types
//     (message_start, content_block_start, content_block_delta,
//      content_block_stop, message_delta, message_stop).
//
// Model id parsing: same as /v1/chat/completions —
//   "achilles", "achilles-fast", "achilles-max", "achilles:<wf>:<m>".
// We also accept "claude-*" model ids transparently — the user's existing
// SDK code keeps working unchanged.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { features } from '@/lib/env'
import { councilCostCents } from '@/lib/pricing'
import { route, type Workflow, type DepthMode } from '@/lib/router'
import { runCouncil } from '@/lib/council'
import { planById, canRun, clampModeToPlan } from '@/lib/plans'
import { logEvent } from '@/lib/telemetry'
import { checkTierRateLimit, logRateLimit, TIER_LIMITS, withRateLimitHeaders } from '@/lib/rate-limit-tier'
import { authenticateKey, touchLastUsed } from '@/lib/key-auth'
import { resolveConversation, loadHistory, saveTurn, mergeWithHistory } from '@/lib/conversations'
import type { ChatMessage } from '@/lib/providers'

function anthropicErr(status: number, type: string, message: string) {
  // Anthropic error format: { type: "error", error: { type, message } }
  return new Response(JSON.stringify({ type: 'error', error: { type, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const VALID_WORKFLOWS: Workflow[] = [
  'trivial','chat','short_code','big_code','research','deep_reasoning',
  'math','creative','long_context','vision','translation','tool_call',
]

function parseModelId(model: string): { mode?: DepthMode; workflow?: Workflow } {
  if (!model) return {}
  // Claude model ids pass through unchanged → router decides.
  if (/^claude-/i.test(model)) return {}
  const normalized = model
    .replace(/^achilles$/, 'fm-council')
    .replace(/^achilles-/, 'fm-council-')
    .replace(/^achilles:/, 'fm-council:')
  if (normalized === 'fm-council') return {}
  if (normalized === 'fm-council-fast')     return { mode: 'fast' }
  if (normalized === 'fm-council-balanced') return { mode: 'balanced' }
  if (normalized === 'fm-council-max')      return { mode: 'max' }
  const m = /^fm-council:([a-z_]+)(?::(fast|balanced|max))?$/i.exec(normalized)
  if (m) {
    const wf = m[1] as Workflow
    return {
      workflow: VALID_WORKFLOWS.includes(wf) ? wf : undefined,
      mode: (m[2] as DepthMode) ?? undefined,
    }
  }
  return {}
}

/** Flatten Anthropic message content (string OR array of content blocks)
 *  to a single string for council ChatMessage. Preserves text + image-url
 *  markers. */
function flattenContent(c: any): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) {
    return c.map((p: any) => {
      if (p?.type === 'text')  return p.text ?? ''
      if (p?.type === 'image') {
        // Anthropic format: { type: "image", source: { type:"base64"|"url", media_type, data|url } }
        const src = p.source
        if (src?.type === 'url')    return `[image_url: ${src.url}]`
        if (src?.type === 'base64') return `[image_b64: ${src.media_type ?? 'image'}]`
      }
      return ''
    }).join('\n')
  }
  return ''
}

/** Anthropic uses a top-level `system` param instead of a system message in
 *  the messages array. Prepend it as a council system message. */
function normalizeAnthropicMessages(body: any): ChatMessage[] {
  const out: ChatMessage[] = []
  if (typeof body?.system === 'string' && body.system.length > 0) {
    out.push({ role: 'system', content: body.system })
  } else if (Array.isArray(body?.system)) {
    // Newer SDK uses an array of text blocks for `system`.
    const sysText = body.system.map((p: any) => p?.text ?? '').filter(Boolean).join('\n')
    if (sysText) out.push({ role: 'system', content: sysText })
  }
  for (const m of body?.messages ?? []) {
    out.push({ role: m.role, content: flattenContent(m.content) })
  }
  return out
}

export async function POST(req: NextRequest) {
  // ── Auth ────────────────────────────────────────────────────
  const auth = await authenticateKey(req)
  if (!auth.ok) return anthropicErr(auth.status, auth.type, auth.message)
  const { apiKey } = auth

  touchLastUsed(apiKey.id)

  // ── Parse body ──────────────────────────────────────────────
  let body: any
  try { body = await req.json() } catch { return anthropicErr(400, 'invalid_request_error', 'Body is not valid JSON.') }
  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return anthropicErr(400, 'invalid_request_error', 'messages must be a non-empty array.')
  }

  const messages = normalizeAnthropicMessages(body)
  const wantStream: boolean = body?.stream === true
  const modelId: string = body?.model ?? 'achilles'

  // ── Conversation context (non-standard Anthropic extension) ──
  const reqConvId = typeof body?.conversation_id === 'string' ? body.conversation_id : null
  const conv = reqConvId
    ? await resolveConversation({ userId: apiKey.userId, apiKeyId: apiKey.id, requested: reqConvId })
    : null
  const history = conv && !conv.isNew ? await loadHistory(conv.conversationId) : []
  const finalMessages: ChatMessage[] = conv ? mergeWithHistory(history, messages) : messages

  if (!features.council) {
    return anthropicErr(503, 'overloaded_error',
      'Council not configured: set GROQ_API_KEY (router) + GEMINI_API_KEY at minimum.')
  }

  // ── Route ───────────────────────────────────────────────────
  const override = parseModelId(modelId)
  if (typeof body?.workflow === 'string' && VALID_WORKFLOWS.includes(body.workflow)) {
    override.workflow = body.workflow as Workflow
  }
  if (['fast','balanced','max'].includes(body?.mode)) override.mode = body.mode as DepthMode
  const userPickedMode = override.mode != null

  const decision = await route(finalMessages, override)
  const plan = planById(apiKey.user.plan)
  if (!userPickedMode) decision.mode = clampModeToPlan(plan, decision.mode)

  // ── Tier-aware rate limit ───────────────────────────────────
  const rateVerdict = await checkTierRateLimit({
    plan: plan.id as any,
    apiKeyId: apiKey.id,
    userId: apiKey.userId,
    isLongContext: decision.workflow === 'long_context',
  })
  if (!rateVerdict.ok) {
    logRateLimit({ v: rateVerdict, apiKeyId: apiKey.id, userId: apiKey.userId, plan: plan.id as any, workflow: decision.workflow, mode: decision.mode })
    const h = new Headers({ 'content-type': 'application/json' })
    withRateLimitHeaders(h, rateVerdict, TIER_LIMITS[plan.id as keyof typeof TIER_LIMITS].perKeyRpm)
    return new Response(JSON.stringify({
      type: 'error',
      error: { type: 'rate_limit_error', message: `Slow down — you hit ${rateVerdict.limitLabel}. Try again in ${Math.ceil(rateVerdict.retryAfterMs / 1000)}s.`, retry_after_ms: rateVerdict.retryAfterMs, limit: rateVerdict.limitLabel },
    }), { status: 429, headers: h })
  }

  // ── Plan gate ───────────────────────────────────────────────
  const access = canRun(plan, decision.workflow, decision.mode)
  if (!access.ok) {
    logEvent({
      kind: 'plan_gate_block',
      workflow: decision.workflow, mode: decision.mode,
      ok: false, userId: apiKey.userId,
      errorClass: 'auth',
      errorMsg: `api_key plan=${plan.id} → needs ${access.suggestUpgrade}: ${access.reason}`,
    })
    return anthropicErr(402, 'permission_error',
      `${access.reason} Your API key is on the ${plan.name} tier. Top up at /plans to unlock.`)
  }

  const costCents = Math.ceil(councilCostCents(decision.workflow, decision.mode) * (plan.costMultiplierBps / 10000))

  // ── Run ─────────────────────────────────────────────────────
  const { stream: textStream } = await runCouncil(
    (await (await import('@/lib/toolRunner')).searchAugmentMessages(finalMessages, decision.workflow)).messages,
    decision,
  )
  const requestId = `msg_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`
  const displayModel = `achilles:${decision.workflow}:${decision.mode}`

  if (wantStream) {
    const encoder = new TextEncoder()
    const sse = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sseSend = (event: string, data: any) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        }

        // 1. message_start
        sseSend('message_start', {
          type: 'message_start',
          message: {
            id: requestId,
            type: 'message',
            role: 'assistant',
            content: [],
            model: displayModel,
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 0, output_tokens: 0 },
          },
        })

        // 2. content_block_start (single text block at index 0)
        sseSend('content_block_start', {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        })

        let stats
        let assistantBuf = ''
        try {
          let res: IteratorResult<string, any>
          while (!(res = await textStream.next()).done) {
            assistantBuf += res.value
            sseSend('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: res.value },
            })
          }
          stats = res.value
        } catch (e: any) {
          let emitted = false
          if (assistantBuf.length === 0) {
            try {
              const { buildFallbackAnswer, fallbackApplies } = await import('@/lib/fallbackAnswer')
              // FIX: convert union content to string
              const lastUserRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
              const lastUser = typeof lastUserRaw === 'string' ? lastUserRaw : ''
              if (fallbackApplies(decision.workflow, lastUser)) {
                const fb = await buildFallbackAnswer(lastUser)
                if (fb) {
                  assistantBuf += fb.text
                  sseSend('content_block_delta', {
                    type: 'content_block_delta', index: 0,
                    delta: { type: 'text_delta', text: fb.text },
                  })
                  emitted = true
                }
              }
            } catch { /* fall through */ }
          }
          if (!emitted) {
            sseSend('content_block_delta', {
              type: 'content_block_delta', index: 0,
              delta: { type: 'text_delta', text: `\n[council error: ${e?.message ?? 'unknown'}]` },
            })
          }
        }

        // 3. content_block_stop
        sseSend('content_block_stop', { type: 'content_block_stop', index: 0 })

        // 4. message_delta with stop_reason + final usage
        sseSend('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: {
            input_tokens: stats?.totalInputTokens ?? 0,
            output_tokens: stats?.totalOutputTokens ?? 0,
          },
        })

        // 5. message_stop
        sseSend('message_stop', { type: 'message_stop' })

        controller.close()

        // Only charge if the council actually produced a response (stats defined
        // AND allMembersFailed is not true — mirrors the playground route guard).
        const allFailed = stats?.allMembersFailed === true
        const billCents = (stats && !allFailed) ? costCents : 0
        await debitAndLog(apiKey.userId, apiKey.id, displayModel,
          allFailed ? 502 : 200, allFailed ? 'all_members_failed' : null,
          stats?.totalInputTokens ?? 0, stats?.totalOutputTokens ?? 0,
          billCents, stats?.totalLatencyMs ?? 0).catch(() => {})
        logEvent({
          kind: 'workflow_complete',
          workflow: decision.workflow, mode: decision.mode, ok: !allFailed,
          latencyMs: stats?.totalLatencyMs ?? 0,
          tokensIn: stats?.totalInputTokens ?? 0,
          tokensOut: stats?.totalOutputTokens ?? 0,
          userId: apiKey.userId,
          ...(allFailed ? { errorClass: 'capacity', errorMsg: 'all_members_failed' } : {}),
        })

        if (conv && assistantBuf) {
          const lastUserIncomingRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
          const lastUserIncoming = typeof lastUserIncomingRaw === 'string' ? lastUserIncomingRaw : ''
          if (lastUserIncoming) {
            saveTurn({
              conversationId: conv.conversationId,
              userContent: lastUserIncoming,
              assistantContent: assistantBuf,
            }).catch(() => {})
          }
        }
      },
      async cancel() { /* client disconnected */ },
    })

    return new Response(sse, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
      },
    })
  }

  // ── Non-streaming: collect, return single message ───────────
  let buf = ''
  let stats
  try {
    let res: IteratorResult<string, any>
    while (!(res = await textStream.next()).done) buf += res.value
    stats = res.value
  } catch (e: any) {
    const msg = e?.message ?? 'Council failed'
    // Detect upstream provider 429 → convert to overloaded_error with retry hint.
    if (/429|rate.?limit|too\s+many/i.test(msg)) {
      // Try to pull a "try again in Xs" hint from the upstream message.
      const m = /try\s+again\s+in\s+([\d.]+)\s*([ms]?)/i.exec(msg)
      const secs = m ? Math.ceil(parseFloat(m[1]) * (m[2] === 'm' ? 60 : 1)) : 30
      return new Response(JSON.stringify({
        type: 'error',
        error: { type: 'overloaded_error', message: `Upstream provider is rate-limited. Retry in ~${secs}s.`, retry_after_ms: secs * 1000 },
      }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(secs) } })
    }
    return anthropicErr(502, 'api_error', msg)
  }

  const responseJson: any = {
    id: requestId,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: buf }],
    model: displayModel,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: stats.totalInputTokens,
      output_tokens: stats.totalOutputTokens,
    },
  }
  if (conv) responseJson.conversation_id = conv.conversationId

  if (conv && buf) {
    const lastUserIncomingRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
    const lastUserIncoming = typeof lastUserIncomingRaw === 'string' ? lastUserIncomingRaw : ''
    if (lastUserIncoming) {
      saveTurn({
        conversationId: conv.conversationId,
        userContent: lastUserIncoming,
        assistantContent: buf,
      }).catch(() => {})
    }
  }

  await debitAndLog(apiKey.userId, apiKey.id, displayModel,
    stats.allMembersFailed ? 502 : 200,
    stats.allMembersFailed ? 'all_members_failed' : null,
    stats.totalInputTokens, stats.totalOutputTokens,
    stats.allMembersFailed ? 0 : costCents,
    stats.totalLatencyMs).catch(() => {})
  logEvent({
    kind: 'workflow_complete',
    workflow: decision.workflow, mode: decision.mode, ok: !stats.allMembersFailed,
    latencyMs: stats.totalLatencyMs,
    tokensIn: stats.totalInputTokens,
    tokensOut: stats.totalOutputTokens,
    userId: apiKey.userId,
    ...(stats.allMembersFailed ? { errorClass: 'capacity', errorMsg: 'all_members_failed' } : {}),
  })

  return new Response(JSON.stringify(responseJson), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

async function debitAndLog(
  userId: number, apiKeyId: number, model: string, status: number, errorCode: string | null,
  inputTokens: number, outputTokens: number, costCents: number, durationMs: number,
) {
  try {
    await prisma.$transaction([
      prisma.usageLog.create({
        data: {
          userId, apiKeyId, model,
          inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0,
          costCents, status, errorCode: errorCode ?? undefined, durationMs,
        },
      }),
      ...(costCents > 0 ? [
        prisma.user.update({
          where: { id: userId },
          data: { balanceCents: { decrement: costCents } },
        }),
        prisma.billingTransaction.create({
          data: {
            userId, kind: 'usage', status: 'completed',
            amountCents: -costCents, note: model, completedAt: new Date(),
          },
        }),
      ] : []),
    ])
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('messages debitAndLog failed:', e)
  }
}

export const runtime = 'nodejs'
export const maxDuration = 60
