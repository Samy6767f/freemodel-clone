// Telemetry — the Observer system's eyes.
//
// Every meaningful step in the council writes one row here. Calls are
// fire-and-forget: never await, never throw upstream. A failure to log
// must never break the user request.
//
// The Observer (lib/observer.ts) reads from this table to spot model
// failures, latency drift, and capacity issues — then writes its findings
// to ObserverReport.

import { prisma } from './db'

export type ErrorClass =
  | 'timeout'
  | 'rate_limit'
  | 'auth'
  | 'bad_request'
  | 'capacity'
  | 'server'
  | 'unknown'

export type CouncilEventKind =
  | 'member_call'
  | 'judge_call'
  | 'synth_call'
  | 'router_decision'
  | 'workflow_complete'
  | 'plan_gate_block'

export type LogInput = {
  kind: CouncilEventKind
  provider?: string
  model?: string
  workflow?: string
  mode?: string
  ok?: boolean
  latencyMs?: number
  errorClass?: ErrorClass | null
  errorMsg?: string | null
  tokensIn?: number
  tokensOut?: number
  userId?: number | null
}

/** Fire-and-forget. Never blocks the caller, never throws.
 *  Use this from inside the hot path (providers.ts, council.ts). */
export function logEvent(input: LogInput): void {
  // Don't bother waiting on this — if the DB is down or slow, the user's
  // council request must not stall.
  void prisma.councilEvent.create({
    data: {
      kind: input.kind,
      provider: input.provider ?? null,
      model: input.model ?? null,
      workflow: input.workflow ?? null,
      mode: input.mode ?? null,
      ok: input.ok ?? true,
      latencyMs: input.latencyMs ?? 0,
      errorClass: input.errorClass ?? null,
      errorMsg: input.errorMsg ? input.errorMsg.slice(0, 500) : null,
      tokensIn: input.tokensIn ?? 0,
      tokensOut: input.tokensOut ?? 0,
      userId: input.userId ?? null,
    },
  }).catch(() => {
    // Swallow. Logging failures are not user-facing.
  })
}

/** Best-effort classification of an upstream error message. Done at log
 *  time so the Observer doesn't have to NLP the same regex over a million
 *  rows. Order matters — the first matching class wins. */
export function classifyError(raw: string | undefined | null): ErrorClass {
  if (!raw) return 'unknown'
  const s = raw.toLowerCase()
  if (s.includes('aborted') || s.includes('timeout') || s.includes('timed out')) return 'timeout'
  if (s.includes('rate limit') || s.includes('rate_limit') || s.includes(' 429') || s.includes('quota')) return 'rate_limit'
  if (s.includes('unauthorized') || s.includes('invalid api key') || s.includes('forbidden') ||
      s.includes(' 401') || s.includes(' 403')) return 'auth'
  if (s.includes('resourceexhausted') || s.includes('workers are busy') ||
      s.includes('no endpoints') || s.includes('capacity') ||
      s.includes('insufficient') || s.includes(' 503')) return 'capacity'
  if (s.includes('invalid') || s.includes('does not exist') || s.includes('decommissioned') ||
      s.includes('unit variant') || s.includes(' 400') || s.includes(' 404') ||
      s.includes(' 410')) return 'bad_request'
  if (s.includes(' 500') || s.includes(' 502') || s.includes(' 504') ||
      s.includes('internal server') || s.includes('bad gateway')) return 'server'
  return 'unknown'
}

/** Compute live model health from the event log. Used by council.pruneTeam
 *  to skip unhealthy members + by /admin/observer to render the dashboard.
 *  Cheap query thanks to (provider, model, createdAt) index. */
export async function getModelHealth(
  provider: string,
  model: string,
  windowMs: number = 6 * 60 * 60 * 1000, // 6h
): Promise<{
  calls: number
  ok: number
  okRate: number
  p50LatencyMs: number
  p95LatencyMs: number
  lastError?: string
  lastErrorClass?: ErrorClass
  lastErrorAt?: Date
}> {
  const since = new Date(Date.now() - windowMs)
  const rows = await prisma.councilEvent.findMany({
    where: {
      kind: 'member_call',
      provider,
      model,
      createdAt: { gte: since },
    },
    select: { ok: true, latencyMs: true, errorMsg: true, errorClass: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  if (rows.length === 0) {
    return { calls: 0, ok: 0, okRate: 1, p50LatencyMs: 0, p95LatencyMs: 0 }
  }

  const okCount = rows.filter((r) => r.ok).length
  const latencies = rows.filter((r) => r.ok).map((r) => r.latencyMs).sort((a, b) => a - b)
  const p = (q: number) => latencies.length
    ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))]
    : 0
  const lastErr = rows.find((r) => !r.ok)

  return {
    calls: rows.length,
    ok: okCount,
    okRate: okCount / rows.length,
    p50LatencyMs: p(0.5),
    p95LatencyMs: p(0.95),
    lastError: lastErr?.errorMsg ?? undefined,
    lastErrorClass: (lastErr?.errorClass as ErrorClass | null) ?? undefined,
    lastErrorAt: lastErr?.createdAt,
  }
}

/** Aggregate health across all distinct (provider, model) in the window.
 *  Used by /admin/observer to render the big table without N+1ing. */
export async function getAllModelHealth(
  windowMs: number = 6 * 60 * 60 * 1000,
): Promise<Array<{
  provider: string
  model: string
  calls: number
  ok: number
  okRate: number
  p50LatencyMs: number
  p95LatencyMs: number
  lastErrorMsg?: string
  lastErrorClass?: ErrorClass
  lastErrorAt?: Date
}>> {
  const since = new Date(Date.now() - windowMs)
  const rows = await prisma.councilEvent.findMany({
    where: { kind: 'member_call', createdAt: { gte: since } },
    select: {
      provider: true, model: true, ok: true, latencyMs: true,
      errorMsg: true, errorClass: true, createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  })

  // Group by provider/model.
  const groups = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!r.provider || !r.model) continue
    const k = `${r.provider}/${r.model}`
    const g = groups.get(k)
    if (g) g.push(r); else groups.set(k, [r])
  }

  const out: any[] = []
  for (const [k, g] of groups.entries()) {
    const slash = k.indexOf('/')
    const provider = k.slice(0, slash)
    const model = k.slice(slash + 1)
    const okCount = g.filter((r) => r.ok).length
    const latencies = g.filter((r) => r.ok).map((r) => r.latencyMs).sort((a, b) => a - b)
    const p = (q: number) => latencies.length
      ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))]
      : 0
    const lastErr = g.find((r) => !r.ok)
    out.push({
      provider, model,
      calls: g.length,
      ok: okCount,
      okRate: okCount / g.length,
      p50LatencyMs: p(0.5),
      p95LatencyMs: p(0.95),
      lastErrorMsg: lastErr?.errorMsg ?? undefined,
      lastErrorClass: (lastErr?.errorClass as ErrorClass | null) ?? undefined,
      lastErrorAt: lastErr?.createdAt,
    })
  }
  // Sort: unhealthy first (so admin sees the problems at the top).
  return out.sort((a, b) => a.okRate - b.okRate || b.p95LatencyMs - a.p95LatencyMs)
}
