// POST /api/playground/chat
//
// Lets the logged-in user run the council from the dashboard playground
// without pasting their own API key. Auth is via the user session cookie,
// not an ach_* key — so we deduct from balance directly here.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { features } from '@/lib/env'
import { route, type Workflow, type DepthMode } from '@/lib/router'
import { runCouncil } from '@/lib/council'
import { councilCostCents } from '@/lib/pricing'
import { planById, canRun, clampModeToPlan } from '@/lib/plans'
import { logEvent } from '@/lib/telemetry'
import { checkTierRateLimit, logRateLimit, TIER_LIMITS, withRateLimitHeaders } from '@/lib/rate-limit-tier'
import { resolveConversation, loadHistory, saveTurn, mergeWithHistory } from '@/lib/conversations'
import type { ChatMessage } from '@/lib/providers'
import { withCodeExecution } from '@/lib/codeExec'

const VALID_WORKFLOWS: Workflow[] = [
  'trivial','chat','short_code','big_code','research','deep_reasoning',
  'math','creative','long_context','vision','translation','tool_call',
]

function err(status: number, msg: string) {
  return new Response(JSON.stringify({ error: { type: 'invalid_request', message: msg } }), {
    status, headers: { 'content-type': 'application/json' },
  })
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUserApi()
    if (!features.council) return err(503, 'Council not configured — set at least one provider API key (GROQ, GEMINI, CEREBRAS, MISTRAL, NVIDIA, or SAMBANOVA).')
    if (user.balanceCents <= 0) return err(402, 'Insufficient balance — top up at /dashboard/billing.')

    const body = await req.json().catch(() => null) as any
    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return err(400, 'messages required')
    }
    const incoming: ChatMessage[] = body.messages.map((m: any) => ({
      role: m.role,
      // Preserve multimodal array content (images). Previously this discarded
      // array content by coercing to string — that broke vision uploads.
      content: Array.isArray(m.content)
        ? m.content.filter((p: any) => p?.type === 'text' || p?.type === 'image_url')
        : (typeof m.content === 'string' ? m.content : ''),
    }))

    // ── Conversation context ───────────────────────────────────
    // Client passes `conversation_id` to continue an existing thread, or
    // omits / sends 'new' to start fresh. Either way we get a real id back
    // and emit it on the SSE so the UI can stash it for the next turn.
    const conv = await resolveConversation({
      userId: user.id,
      requested: typeof body?.conversation_id === 'string' ? body.conversation_id : null,
    })
    const history = conv.isNew ? [] : await loadHistory(conv.conversationId)
    const messages: ChatMessage[] = mergeWithHistory(history, incoming)

    const override: { workflow?: Workflow; mode?: DepthMode; refine?: boolean } = {}
    if (typeof body?.workflow === 'string' && VALID_WORKFLOWS.includes(body.workflow)) override.workflow = body.workflow
    if (['fast','balanced','max'].includes(body?.mode)) override.mode = body.mode as DepthMode
    // Refinement is ON by default in the playground. Client can set
    // useRefined:false to disable the polish (toggle: "ask exactly as I wrote").
    const useRefined: boolean = body?.useRefined !== false
    override.refine = useRefined
    // Track whether the user explicitly picked a mode. If they did NOT (i.e.
    // they're on "auto"), we silently degrade router-picked modes to whatever
    // the user's tier allows. If they DID pick a mode that's locked, we still
    // 402 — that's what the lock icon promised.
    const userPickedMode = override.mode != null

    const decision = await route(messages, override)
    const plan = planById(user.plan)

    // Auto-mode tier safety: clamp the router's pick down to the highest mode
    // the user's plan allows. This is why the 'auto' button now ALWAYS returns
    // an answer — it can't pick a mode the user can't afford.
    if (!userPickedMode) {
      decision.mode = clampModeToPlan(plan, decision.mode)
    }

    // If the router produced a refined prompt AND the user hasn't opted out,
    // replace the last user message content with the refined version before
    // we hand it to the council. The original is still surfaced to the UI via
    // the fm_routing SSE event so the user can see what got polished.
    const finalMessages: ChatMessage[] = messages.slice()
    if (useRefined && decision.refined_prompt) {
      for (let i = finalMessages.length - 1; i >= 0; i--) {
        if (finalMessages[i].role === 'user') {
          finalMessages[i] = { ...finalMessages[i], content: decision.refined_prompt }
          break
        }
      }
    }

    // Tier-aware rate limit — checked AFTER routing so we know whether this
    // request is hitting the long_context arena (which has its own cap).
    const rateVerdict = await checkTierRateLimit({
      plan: plan.id as any,
      apiKeyId: user.id,        // playground uses session, not a key — use userId as the bucket
      userId: user.id,
      isLongContext: decision.workflow === 'long_context',
    })
    if (!rateVerdict.ok) {
      logRateLimit({ v: rateVerdict, userId: user.id, plan: plan.id as any, workflow: decision.workflow, mode: decision.mode })
      const h = new Headers({ 'content-type': 'application/json' })
      withRateLimitHeaders(h, rateVerdict, TIER_LIMITS[plan.id as keyof typeof TIER_LIMITS].perKeyRpm)
      return new Response(JSON.stringify({
        error: {
          type: 'rate_limit_exceeded',
          message: `Slow down — you hit ${rateVerdict.limitLabel}. Try again in ${Math.ceil(rateVerdict.retryAfterMs / 1000)}s.`,
          retry_after_ms: rateVerdict.retryAfterMs,
          limit: rateVerdict.limitLabel,
        },
      }), { status: 429, headers: h })
    }

    // Plan gate — block locked workflows / depths with a helpful upgrade nudge.
    const access = canRun(plan, decision.workflow, decision.mode)
    if (!access.ok) {
      logEvent({
        kind: 'plan_gate_block',
        workflow: decision.workflow, mode: decision.mode,
        ok: false, userId: user.id,
        errorClass: 'auth',
        errorMsg: `plan=${plan.id} → ${access.suggestUpgrade}: ${access.reason}`,
      })
      const thresholdDollars =
        access.suggestUpgrade === 'champion' ? 20 :
        access.suggestUpgrade === 'hero'     ? 50 : 70
      return Response.json({
        error: {
          type: 'plan_gated',
          message: `${access.reason} Top up to lifetime $${thresholdDollars} to unlock — see /plans.`,
          suggestPlan: access.suggestUpgrade,
        },
      }, { status: 402 })
    }

    const costCentsPlanned = Math.ceil(councilCostCents(decision.workflow, decision.mode) * (plan.costMultiplierBps / 10000))
    // Always-search augmentation: for info-seeking arenas, prepend web search
    // results so the answer is grounded in current facts. Free-tier search
    // chain handles backend rotation; on failure we proceed without it.
    const { searchAugmentMessages } = await import('@/lib/toolRunner')
    // Anti-repetition injection: if the last user message is very short banter
    // (≤10 chars, no real content) AND the previous assistant message exists,
    // inject a hard system instruction so the model can't just repeat it.
    // This is the root cause of "Why → same line / ? → same line / h → same line".
    const lastUserMsg = [...finalMessages].reverse().find((m) => m.role === 'user')
    const lastAssistantMsg = [...finalMessages].reverse().find((m) => m.role === 'assistant')
    // FIX: Handle content that could be either string or array
    const userContentRaw = lastUserMsg?.content
    const userContentStr = typeof userContentRaw === 'string' ? userContentRaw : ''
    const isShortBanter = userContentStr.trim().length <= 12
    if (isShortBanter && lastAssistantMsg?.content) {
      const prevLine = typeof lastAssistantMsg.content === 'string' 
        ? lastAssistantMsg.content.trim().slice(0, 200)
        : ''
      if (prevLine) {
        const antiRepeat: ChatMessage = {
          role: 'system',
          content: `ANTI-REPETITION LOCK — your previous response was: "${prevLine}"\n` +
            `The user's new message is very short banter/pushback. You MUST NOT repeat or paraphrase the above sentence.\n` +
            `Instead: respond with personality. Options:\n` +
            `- Bare confirm: "Yep." / "Still me." / "Every time."\n` +
            `- Confirm + new fact: "Yep — named after the Greek hero. Seemed fitting for an AI."\n` +
            `- Playful: "Still me — something on your mind? 😄"\n` +
            `- Curious: "Yeah. What's up?"\n` +
            `Pick whichever fits. One short sentence. Do NOT say the locked phrase above.`,
        }
        finalMessages.splice(finalMessages.length - 1, 0, antiRepeat)
      }
    }

    const augmented = await searchAugmentMessages(finalMessages, decision.workflow)
    const messagesForCouncil = augmented.messages
    const { stream: rawStream, team } = await runCouncil(messagesForCouncil, decision)
    // FIX: Handle content that could be either string or array for code execution
    const lastUserRaw = [...incoming].reverse().find((m) => m.role === 'user')?.content ?? ''
    const lastUserText = typeof lastUserRaw === 'string' ? lastUserRaw : ''
    // Wire code execution: if the user asked to "run"/"execute" code, Piston
    // runs the extracted block and appends a real Output: section.
    const textStream = withCodeExecution(rawStream, lastUserText, decision.workflow)

    const encoder = new TextEncoder()
    const requestId = `pg-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
    const created = Math.floor(Date.now() / 1000)
    const displayModel = `achilles:${decision.workflow}:${decision.mode}`

    const sse = new ReadableStream<Uint8Array>({
      async start(controller) {
        // 1. routing event (custom)
        // We deliberately do NOT ship the refined prompt or the original
        // back to the client — the polish stays internal. Surface only the
        // boolean so the UI can show a "✨ tightened" badge.
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          fm_routing: {
            workflow: decision.workflow,
            mode: decision.mode,
            eta_seconds: decision.eta_seconds,
            rationale: decision.rationale,
            refinement_applied: Boolean(useRefined && decision.refined_prompt),
            conversation_id: conv.conversationId,
            team: {
              members: team.members.map((m) => `${m.provider}/${m.model}`),
              judge: team.judge === 'cohere_rerank' ? 'cohere/rerank-v3.5'
                                                   : `${team.judge.provider}/${team.judge.model}`,
              synthesizer: team.synthesizer ? `${team.synthesizer.provider}/${team.synthesizer.model}` : null,
            },
          },
        })}\n\n`))

        let stats
        let assistantBuf = ''
        try {
          let res: IteratorResult<string, any>
          while (!(res = await textStream.next()).done) {
            assistantBuf += res.value
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({
              id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
              choices: [{ index: 0, delta: { content: res.value }, finish_reason: null }],
            })}\n\n`))
          }
          stats = res.value
        } catch (e: any) {
          // Universal fallback — council failed completely. Run a quick web
          // search and stream a rule-based answer so the user never sees a
          // raw error. Only fires if NOTHING was streamed yet (we don't want
          // to splice a fallback into a partial answer).
          const promptedAlready = assistantBuf.length > 0
          let fallbackEmitted = false
          if (!promptedAlready) {
            try {
              const { buildFallbackAnswer, fallbackApplies } = await import('@/lib/fallbackAnswer')
              const lastUser = [...incoming].reverse().find((m) => m.role === 'user')?.content ?? ''
              const lastUserStr = typeof lastUser === 'string' ? lastUser : ''
              if (fallbackApplies(decision.workflow, lastUserStr)) {
                const fb = await buildFallbackAnswer(lastUserStr)
                if (fb) {
                  assistantBuf += fb.text
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({
                    choices: [{ delta: { content: fb.text }, finish_reason: null }],
                  })}\n\n`))
                  fallbackEmitted = true
                }
              }
            } catch { /* keep going to the error message below */ }
          }
          if (!fallbackEmitted) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({
              choices: [{ delta: { content: `\n[council error: ${e?.message ?? 'unknown'}]` }, finish_reason: 'stop' }],
            })}\n\n`))
          }
        }

        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          id: requestId, object: 'chat.completion.chunk', created, model: displayModel,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: stats ? {
            prompt_tokens: stats.totalInputTokens,
            completion_tokens: stats.totalOutputTokens,
            total_tokens: stats.totalInputTokens + stats.totalOutputTokens,
            // Only charge if at least one member produced a draft.
            fm_cost_cents: stats.allMembersFailed ? 0 : costCentsPlanned,
            fm_all_failed: !!stats.allMembersFailed,
            fm_council: {
              judge: stats.judgeUsed,
              synthesizer: stats.synthesizerUsed,
              members: stats.perMember,
              total_latency_ms: stats.totalLatencyMs,
            },
          } : undefined,
        })}\n\n`))
        controller.enqueue(encoder.encode(`data: [DONE]\n\n`))
        controller.close()

        // Bill the user (only if at least one member produced a draft).
        const billCents = stats?.allMembersFailed ? 0 : costCentsPlanned

        // Telemetry — let the Observer see how this workflow performed.
        logEvent({
          kind: 'workflow_complete',
          workflow: decision.workflow,
          mode: decision.mode,
          ok: !stats?.allMembersFailed,
          latencyMs: stats?.totalLatencyMs ?? 0,
          tokensIn: stats?.totalInputTokens ?? 0,
          tokensOut: stats?.totalOutputTokens ?? 0,
          userId: user.id,
          errorClass: stats?.allMembersFailed ? 'capacity' : null,
          errorMsg: stats?.allMembersFailed
            ? `all ${stats?.perMember?.length ?? 0} members failed`
            : null,
        })
        try {
          await prisma.$transaction([
            prisma.usageLog.create({
              data: {
                userId: user.id, apiKeyId: null,
                model: displayModel,
                inputTokens: stats?.totalInputTokens ?? 0,
                outputTokens: stats?.totalOutputTokens ?? 0,
                cacheReadTokens: 0, cacheWriteTokens: 0,
                costCents: billCents,
                status: stats?.allMembersFailed ? 502 : 200,
                errorCode: stats?.allMembersFailed ? 'all_members_failed' : undefined,
                durationMs: stats?.totalLatencyMs ?? 0,
              },
            }),
            ...(billCents > 0 ? [
              prisma.user.update({
                where: { id: user.id },
                data: { balanceCents: { decrement: billCents } },
              }),
              prisma.billingTransaction.create({
                data: {
                  userId: user.id, kind: 'usage', status: 'completed',
                  amountCents: -billCents, note: `playground · ${displayModel}`, completedAt: new Date(),
                },
              }),
            ] : []),
          ])
        } catch (e) { /* eslint-disable-next-line no-console */ console.error('playground bill failed:', e) }

        const lastUserIncoming = [...incoming].reverse().find((m) => m.role === 'user')?.content ?? ''
        // Extract text-only for DB storage — don't persist base64 image data (too large).
        const userContentForSave = Array.isArray(lastUserIncoming)
          ? lastUserIncoming.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n') || '[image message]'
          : lastUserIncoming
        if (userContentForSave && assistantBuf && !stats?.allMembersFailed) {
          saveTurn({
            conversationId: conv.conversationId,
            userContent: userContentForSave,
            assistantContent: assistantBuf,
          }).catch((e) => { /* eslint-disable-next-line no-console */ console.error('saveTurn failed:', e) })
        }
      },
      async cancel() { /* user navigated away */ },
    })

    return new Response(sse, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export const runtime = 'nodejs'
export const maxDuration = 60
