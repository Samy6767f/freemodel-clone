// OpenAI-compatible endpoint: POST /v1/chat/completions
//
// Drop-in for the OpenAI SDK. Users point any OpenAI client at this URL with
// an ach_* key. We:
//   1. Authenticate the key.
//   2. Rate-limit per key.
//   3. Refuse if balance <= 0.
//   4. Route the prompt to one of 12 workflows × 3 depth modes.
//   5. Run the council and stream the answer as OpenAI SSE chunks.
//   6. Charge the flat per-(workflow × mode) tier after completion.
//
// Special model ids:
//   "achilles"            → router picks workflow + mode (alias of fm-council)
//   "achilles-fast"       → router picks workflow, forces fast mode
//   "achilles-max"        → router picks workflow, forces max mode
//   "achilles:<wf>:<m>"   → fully explicit (e.g. achilles:deep_reasoning:max)
//   "fm-council*"         → legacy aliases — still accepted for the moment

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
import { codenameFor } from '@/lib/codenames'
import { resolveConversation, loadHistory, saveTurn, mergeWithHistory } from '@/lib/conversations'
import { runToolExchange, shouldAutoInjectTools, BUILTIN_TOOLS, searchAugmentMessages } from '@/lib/toolRunner'
import type { ChatMessage } from '@/lib/providers'

/** Strip provider/model identifiers from anything we surface to API callers.
 *  Even verbose/debug mode should reveal codenames (Hermes, Athena, …) and
 *  archetypes — never the real upstream model id. Brand consistency +
 *  prevents users from bypassing the gateway. */
function brandMember(m: { provider: string; model: string; ok: boolean; latencyMs: number; tokensOut: number; error?: string }) {
  const c = codenameFor(`${m.provider}/${m.model}`)
  return {
    champion: c.name,
    archetype: c.archetype,
    ok: m.ok,
    latency_ms: m.latencyMs,
    tokens_out: m.tokensOut,
    ...(m.error ? { error: m.error } : {}),
  }
}
function brandSingle(id: string | null | undefined): string | null {
  if (!id) return null
  if (id === 'none' || id === 'skipped') return id
  if (id === 'cohere_rerank') return 'The Arbiter'
  return codenameFor(id).name
}

function err(status: number, type: string, message: string) {
  return new Response(JSON.stringify({ error: { type, message, code: type } }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const VALID_WORKFLOWS: Workflow[] = [
  'trivial','chat','short_code','big_code','research','deep_reasoning',
  'math','creative','long_context','vision','translation','tool_call',
]

function parseModelId(model: string): { mode?: DepthMode; workflow?: Workflow } {
  // Accept both new "achilles*" and legacy "fm-council*" forms.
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

/** Normalize OpenAI message content. Supports the array form used for
 *  multimodal inputs (image_url parts) by flattening text + image markers. */
function normalizeMessages(raw: any[]): ChatMessage[] {
  return raw.map((m) => {
    let content = ''
    if (typeof m.content === 'string') content = m.content
    else if (Array.isArray(m.content)) {
      content = m.content.map((p: any) => {
        if (p.type === 'text') return p.text ?? ''
        if (p.type === 'image_url') return `[image_url: ${p.image_url?.url ?? ''}]`
        return ''
      }).join('\n')
    }
    return { role: m.role, content, name: m.name }
  })
}

export async function POST(req: NextRequest) {
  // ── Auth ────────────────────────────────────────────────────
  const auth = await authenticateKey(req)
  if (!auth.ok) return err(auth.status, auth.type, auth.message)
  const { apiKey } = auth

  touchLastUsed(apiKey.id)

  // ── Parse body ──────────────────────────────────────────────
  let body: any
  try { body = await req.json() } catch { return err(400, 'invalid_request_error', 'Body is not valid JSON.') }
  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return err(400, 'invalid_request_error', 'messages must be a non-empty array.')
  }

  const messages = normalizeMessages(body.messages)
  const wantStream: boolean = body?.stream === true
  const modelId: string = body?.model ?? 'fm-council'

  // ── Conversation context (optional `conversation_id` extension) ─────
  // OpenAI doesn't ship one natively; we accept a custom field. Clients
  // (Claude Code, your own apps) can opt-in to server-side memory by
  // passing `conversation_id`. Omit it and the endpoint stays stateless
  // (existing SDKs work unchanged).
  const reqConvId = typeof body?.conversation_id === 'string' ? body.conversation_id : null
  const conv = reqConvId
    ? await resolveConversation({ userId: apiKey.userId, apiKeyId: apiKey.id, requested: reqConvId })
    : null
  const history = conv && !conv.isNew ? await loadHistory(conv.conversationId) : []
  const finalMessages: ChatMessage[] = conv ? mergeWithHistory(history, messages) : messages

  // ── Council readiness ───────────────────────────────────────
  if (!features.council) {
    return err(503, 'council_unconfigured',
      'Council not configured: set at least GROQ_API_KEY (router) and GEMINI_API_KEY (judge).')
  }

  // ── Route ───────────────────────────────────────────────────
  const override = parseModelId(modelId)
  // Allow body-level override too: { workflow, mode }
  if (typeof body?.workflow === 'string' && VALID_WORKFLOWS.includes(body.workflow)) {
    override.workflow = body.workflow as Workflow
  }
  if (['fast','balanced','max'].includes(body?.mode)) override.mode = body.mode as DepthMode
  const userPickedMode = override.mode != null

  const decision = await route(finalMessages, override)
  const plan = planById(apiKey.user.plan)
  if (!userPickedMode) decision.mode = clampModeToPlan(plan, decision.mode)

  // ── TOOL CALLING ────────────────────────────────────────────
  // If the caller shipped tools[], OR our auto-inject heuristic fires on a
  // chat/research arena, we bypass the council and run a tool-exchange loop
  // against a tool-capable model. Two execution modes:
  //   - user-declared tools  → execute client-side, surface tool_calls back.
  //   - auto-injected tools  → execute server-side (web_search etc) and
  //                            stream the final answer.
  const userTools: any[] = Array.isArray(body?.tools) ? body.tools : []
  // FIX: Safely extract last user content as string (handles array multimodal content)
  const lastUserMsg = [...finalMessages].reverse().find((m) => m.role === 'user')
  const rawUserContent = lastUserMsg?.content ?? ''
  const lastUserContent = typeof rawUserContent === 'string' ? rawUserContent : ''
  const shouldAuto =
    userTools.length === 0 &&
    (decision.workflow === 'chat' || decision.workflow === 'research') &&
    shouldAutoInjectTools(lastUserContent)
  const useTools = userTools.length > 0 || shouldAuto
  const toolsToUse = userTools.length > 0 ? userTools : BUILTIN_TOOLS
  const autoExecute = userTools.length === 0  // built-ins always execute server-side

  // ── Tier-aware rate limit (after routing so we know if it's long_context).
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
      error: {
        type: 'rate_limit_exceeded',
        message: `Slow down — you hit ${rateVerdict.limitLabel}. Try again in ${Math.ceil(rateVerdict.retryAfterMs / 1000)}s.`,
        code: 'rate_limit_exceeded',
        retry_after_ms: rateVerdict.retryAfterMs,
        limit: rateVerdict.limitLabel,
      },
    }), { status: 429, headers: h })
  }

  // Plan gate.
  const access = canRun(plan, decision.workflow, decision.mode)
  if (!access.ok) {
    logEvent({
      kind: 'plan_gate_block',
      workflow: decision.workflow, mode: decision.mode,
      ok: false, userId: apiKey.userId,
      errorClass: 'auth',
      errorMsg: `api_key plan=${plan.id} → needs ${access.suggestUpgrade}: ${access.reason}`,
    })
    return err(402, 'plan_gated',
      `${access.reason} Your API key is on the ${plan.name} tier. Top up at /plans to unlock.`)
  }

  const costCents = Math.ceil(councilCostCents(decision.workflow, decision.mode) * (plan.costMultiplierBps / 10000))

  // Hoisted: tool branch below needs `verbose` too.
  const verbose =
    req.nextUrl.searchParams.get('debug') === '1' ||
    req.headers.get('x-achilles-debug') === '1'

  // ── Run ─────────────────────────────────────────────────────
  const requestId = `chatcmpl-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`
  const created = Math.floor(Date.now() / 1000)
  // Display model — branded, not a leak.
  const displayModel = useTools
    ? `achilles:tool_call:${decision.mode}`
    : `achilles:${decision.workflow}:${decision.mode}`

  // ── TOOL EXCHANGE branch — short-circuits the council ─────────
  // We always return non-streaming JSON in this branch (OpenAI's tool-calling
  // SDK contract requires the full message + tool_calls before the client
  // round-trips). Auto-executed built-ins are streamed back in one shot.
  if (useTools) {
    let exchange
    try {
      exchange = await runToolExchange({
        messages: finalMessages,
        tools: toolsToUse as any,
        autoExecute,
        temperature: body?.temperature,
        maxTokens: body?.max_tokens ?? 1024,
      })
    } catch (e: any) {
      return err(502, 'tool_exchange_failed', e?.message ?? 'tool exchange failed')
    }

    const message: any = autoExecute || exchange.toolCalls.every((t) => t.result !== '')
      ? { role: 'assistant', content: exchange.finalText }
      : {
          role: 'assistant',
          content: null,
          tool_calls: exchange.toolCalls.map((t, i) => ({
            id: `call_${requestId}_${i}`,
            type: 'function',
            function: { name: t.name, arguments: t.args },
          })),
        }
    const finishReason = (message.tool_calls && message.tool_calls.length > 0) ? 'tool_calls' : 'stop'

    const responseJson: any = {
      id: requestId, object: 'chat.completion', created, model: displayModel,
      choices: [{ index: 0, message, finish_reason: finishReason }],
      usage: {
        prompt_tokens: exchange.inputTokens,
        completion_tokens: exchange.outputTokens,
        total_tokens: exchange.inputTokens + exchange.outputTokens,
      },
    }
    if (conv) responseJson.conversation_id = conv.conversationId
    if (verbose) {
      responseJson.achilles = {
        workflow: 'tool_call',
        mode: decision.mode,
        auto_injected: shouldAuto,
        tools_used: exchange.toolCalls.map((t) => t.name),
        iterations: exchange.iterations,
      }
    }
    // Persist if conversation memory is on.
    if (conv && exchange.finalText) {
      const lastUserIncomingRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
      const lastUserIncoming = typeof lastUserIncomingRaw === 'string' ? lastUserIncomingRaw : ''
      if (lastUserIncoming) {
        saveTurn({
          conversationId: conv.conversationId,
          userContent: lastUserIncoming,
          assistantContent: exchange.finalText,
        }).catch(() => {})
      }
    }
    await debitAndLog(apiKey.userId, apiKey.id, displayModel, 200, null,
      exchange.inputTokens, exchange.outputTokens, costCents, exchange.latencyMs).catch(() => {})
    logEvent({
      kind: 'workflow_complete',
      workflow: 'tool_call', mode: decision.mode, ok: true,
      latencyMs: exchange.latencyMs,
      tokensIn: exchange.inputTokens, tokensOut: exchange.outputTokens,
      userId: apiKey.userId,
    })

    return new Response(JSON.stringify(responseJson), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }

  const { stream: textStream, team } = await runCouncil(
    (await searchAugmentMessages(finalMessages, decision.workflow)).messages,
    decision,
  )

  // Opt-in verbose mode: when the request sends `?debug=1` or the header
  // `x-achilles-debug: 1`, we include the routing event + per-champion stats.
  // Default (clean) response just shows the standard OpenAI shape.
  // (verbose is hoisted above the tool-exchange branch — re-using the same value.)

  if (wantStream) {
    const encoder = new TextEncoder()
    const sse = new ReadableStream<Uint8Array>({
      async start(controller) {
        // Verbose-only: emit a routing event so debug clients can see the
        // arena + mode pick. Default streams stay clean (standard OpenAI
        // chunks only).
        if (verbose) {
          const routingChunk = {
            id: requestId, object: 'chat.completion.routing', created, model: displayModel,
            achilles: {
              workflow: decision.workflow,
              mode: decision.mode,
              eta_seconds: decision.eta_seconds,
              rationale: decision.rationale,
            },
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(routingChunk)}\n\n`))
        }

        // Initial role chunk (OpenAI convention).
        const roleChunk = {
          id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
          choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(roleChunk)}\n\n`))

        let stats
        let assistantBuf = ''
        try {
          let res: IteratorResult<string, any>
          while (!(res = await textStream.next()).done) {
            assistantBuf += res.value
            const chunk = {
              id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
              choices: [{ index: 0, delta: { content: res.value }, finish_reason: null }],
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
          }
          stats = res.value
        } catch (e: any) {
          // Universal fallback (see playground route for rationale).
          let emitted = false
          if (assistantBuf.length === 0) {
            try {
              const { buildFallbackAnswer, fallbackApplies } = await import('@/lib/fallbackAnswer')
              const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
              // Ensure string for fallback
              const lastUserStr = typeof lastUser === 'string' ? lastUser : ''
              if (fallbackApplies(decision.workflow, lastUserStr)) {
                const fb = await buildFallbackAnswer(lastUserStr)
                if (fb) {
                  assistantBuf += fb.text
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({
                    id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
                    choices: [{ index: 0, delta: { content: fb.text }, finish_reason: null }],
                  })}\n\n`))
                  emitted = true
                }
              }
            } catch { /* fall through */ }
          }
          if (!emitted) {
            const errChunk = {
              id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
              choices: [{ index: 0, delta: { content: `\n[council error: ${e?.message ?? 'unknown'}]` }, finish_reason: 'stop' }],
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(errChunk)}\n\n`))
          }
        }

        // Final chunk: finish + usage. fm_council details only in verbose.
        const finalChunk: any = {
          id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: stats ? {
            prompt_tokens: stats.totalInputTokens,
            completion_tokens: stats.totalOutputTokens,
            total_tokens: stats.totalInputTokens + stats.totalOutputTokens,
          } : undefined,
        }
        // Surface conversation_id back so the SDK caller can store it.
        if (conv) finalChunk.conversation_id = conv.conversationId
        if (verbose && stats && finalChunk.usage) {
          finalChunk.usage.achilles = {
            workflow: decision.workflow,
            mode: decision.mode,
            judge: brandSingle(stats.judgeUsed),
            synthesizer: brandSingle(stats.synthesizerUsed),
            members: stats.perMember.map(brandMember),
            total_latency_ms: stats.totalLatencyMs,
          }
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalChunk)}\n\n`))
        controller.enqueue(encoder.encode(`data: [DONE]\n\n`))
        controller.close()

        // Bill + log (fire & forget).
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
          workflow: decision.workflow, mode: decision.mode,
          ok: !allFailed,
          latencyMs: stats?.totalLatencyMs ?? 0,
          tokensIn: stats?.totalInputTokens ?? 0,
          tokensOut: stats?.totalOutputTokens ?? 0,
          userId: apiKey.userId,
          ...(allFailed ? { errorClass: 'capacity', errorMsg: 'all_members_failed' } : {}),
        })

        // Persist the turn if the caller opted into a conversation.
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
      async cancel() { /* client disconnected — outstanding fetches will time out */ },
    })

    return new Response(sse, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
      },
    })
  }

  // ── Non-streaming: collect the stream, return a normal OpenAI response ──
  let buf = ''
  let stats
  try {
    let res: IteratorResult<string, any>
    while (!(res = await textStream.next()).done) buf += res.value
    stats = res.value
  } catch (e: any) {
    return err(502, 'council_error', e?.message ?? 'Council failed')
  }

  const responseJson: any = {
    id: requestId,
    object: 'chat.completion',
    created,
    model: displayModel,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: buf },
      finish_reason: 'stop',
    }],
    usage: {
      prompt_tokens: stats.totalInputTokens,
      completion_tokens: stats.totalOutputTokens,
      total_tokens: stats.totalInputTokens + stats.totalOutputTokens,
    },
  }
  if (verbose) {
    responseJson.achilles = {
      workflow: decision.workflow,
      mode: decision.mode,
      rationale: decision.rationale,
      judge: brandSingle(stats.judgeUsed),
      synthesizer: brandSingle(stats.synthesizerUsed),
      members: stats.perMember.map(brandMember),
    }
  }
  if (conv) responseJson.conversation_id = conv.conversationId

  // Persist this turn for memory across calls.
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
    workflow: decision.workflow, mode: decision.mode,
    ok: !stats.allMembersFailed,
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
    console.error('council debitAndLog failed:', e)
  }
}

export const runtime = 'nodejs'
export const maxDuration = 60
