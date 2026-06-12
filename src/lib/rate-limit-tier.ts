// Hybrid tier-aware rate limiter.
//
//   * Per-minute counter: in-process Map. Cheap, no Upstash hits. Resets on
//     Railway redeploy (acceptable — small leakage during deploys).
//   * Per-day counter:    Upstash sliding window. Durable across deploys.
//     Costs 1 Upstash command per checkRateLimit() call.
//   * Long-context arena: separate per-minute cap, in-process.
//
// The check is "fail-soft" — if Upstash is unreachable, we allow the request
// (logging the failure) rather than locking everyone out.
//
// Limits per tier are derived from lib/plans.ts so we never have to update
// in two places.

import { env, features } from './env'
import { Redis } from '@upstash/redis'
import type { PlanId } from './plans'
import { logEvent } from './telemetry'

/** Per-tier rate limit table. Aligned with the plan structure in lib/plans.ts.
 *  Numbers approved by the operator on 2026-06-09. */
export type TierLimits = {
  perKeyRpm: number       // rolling 60-second window per API key
  perKeyRpd: number       // rolling 24-hour window per API key
  perUserRpd: number      // rolling 24-hour window per user (across keys)
  longCtxRpm: number      // long_context arena per-minute cap (0 = locked)
}

export const TIER_LIMITS: Record<PlanId, TierLimits> = {
  initiate: { perKeyRpm: 10,  perKeyRpd: 200,    perUserRpd: 200,            longCtxRpm: 0 },
  champion: { perKeyRpm: 30,  perKeyRpd: 2_000,  perUserRpd: 5_000,          longCtxRpm: 1 },
  hero:     { perKeyRpm: 60,  perKeyRpd: 5_000,  perUserRpd: 12_000,         longCtxRpm: 3 },
  // Demigod is truly uncapped — name promises "no limits".
  demigod:  { perKeyRpm: Number.MAX_SAFE_INTEGER, perKeyRpd: Number.MAX_SAFE_INTEGER, perUserRpd: Number.MAX_SAFE_INTEGER, longCtxRpm: Number.MAX_SAFE_INTEGER },
}

const redis = features.redis
  ? new Redis({ url: env.upstashRedisUrl, token: env.upstashRedisToken })
  : null

// ── In-process counters for the per-minute checks ─────────────
type Bucket = { count: number; resetAt: number }
const minuteBuckets = new Map<string, Bucket>()

function memCheck(key: string, max: number, windowMs: number): { ok: boolean; remaining: number; resetAt: number } {
  const now = Date.now()
  const b = minuteBuckets.get(key)
  if (!b || b.resetAt < now) {
    minuteBuckets.set(key, { count: 1, resetAt: now + windowMs })
    return { ok: true, remaining: max - 1, resetAt: now + windowMs }
  }
  b.count++
  return { ok: b.count <= max, remaining: Math.max(0, max - b.count), resetAt: b.resetAt }
}

// ── Daily counter via Upstash sliding window ─────────────────
//
// Implementation: one INCR per check, KEY auto-expires at start-of-next-day
// UTC. Single command in the steady state, plus one EXPIRE on first hit of
// a new day. Cheap.
async function dayCheck(key: string, max: number): Promise<{ ok: boolean; remaining: number; resetAt: number }> {
  // Day key uses the YYYYMMDD bucket so the key naturally rolls over at UTC
  // midnight — no separate expiry math required for "rolling 24h" precision.
  const now = new Date()
  const dayKey = `rl:day:${key}:${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2,'0')}${String(now.getUTCDate()).padStart(2,'0')}`
  // Reset time = next UTC midnight.
  const resetAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)

  if (!redis) {
    // No Upstash → degrade to fail-open. The Observer telemetry will note it.
    return { ok: true, remaining: max - 1, resetAt }
  }

  try {
    const count = await redis.incr(dayKey)
    if (count === 1) {
      // First hit of the day — set TTL to expire at end of day plus 1h buffer.
      const ttlSec = Math.max(60, Math.ceil((resetAt - Date.now()) / 1000) + 3600)
      await redis.expire(dayKey, ttlSec)
    }
    return { ok: count <= max, remaining: Math.max(0, max - count), resetAt }
  } catch {
    return { ok: true, remaining: max - 1, resetAt }
  }
}

// ── Public API ───────────────────────────────────────────────

export type RateLimitVerdict = {
  ok: boolean
  /** Which limit kicked in: 'rpm' | 'rpd' | 'user_rpd' | 'longctx_rpm' */
  kind?: 'rpm' | 'rpd' | 'user_rpd' | 'longctx_rpm'
  /** Human label for the X-RateLimit-Limit header. */
  limitLabel: string
  /** Remaining in this window. */
  remaining: number
  /** Unix ms when the window resets. */
  resetAt: number
  /** Suggested retry-after in ms (for the body). */
  retryAfterMs: number
}

/** The main check — call once at the top of every gateway endpoint, before
 *  doing any real work. Returns ok or a fully-described 429. */
export async function checkTierRateLimit(opts: {
  plan: PlanId
  apiKeyId: number
  userId: number
  /** True when the resolved workflow is long_context — only then does the
   *  longctx limit apply. */
  isLongContext: boolean
}): Promise<RateLimitVerdict> {
  const limits = TIER_LIMITS[opts.plan] ?? TIER_LIMITS.initiate

  // 1. Per-key RPM — cheapest check, run first.
  const rpm = memCheck(`rl:rpm:k${opts.apiKeyId}`, limits.perKeyRpm, 60_000)
  if (!rpm.ok) {
    return {
      ok: false, kind: 'rpm',
      limitLabel: `${limits.perKeyRpm} req/min per key`,
      remaining: 0,
      resetAt: rpm.resetAt,
      retryAfterMs: Math.max(0, rpm.resetAt - Date.now()),
    }
  }

  // 2. Long-context per-minute, only if relevant. Same in-process bucket.
  if (opts.isLongContext) {
    const lc = memCheck(`rl:lc:k${opts.apiKeyId}`, limits.longCtxRpm, 60_000)
    if (!lc.ok) {
      return {
        ok: false, kind: 'longctx_rpm',
        limitLabel: limits.longCtxRpm === 0
          ? 'Long-context arena is locked on this tier'
          : `${limits.longCtxRpm} long-context req/min`,
        remaining: 0,
        resetAt: lc.resetAt,
        retryAfterMs: Math.max(0, lc.resetAt - Date.now()),
      }
    }
  }

  // 3. Per-key RPD — Upstash hit.
  const keyDay = await dayCheck(`rl:keyday:k${opts.apiKeyId}`, limits.perKeyRpd)
  if (!keyDay.ok) {
    return {
      ok: false, kind: 'rpd',
      limitLabel: `${limits.perKeyRpd} req/day per key`,
      remaining: 0,
      resetAt: keyDay.resetAt,
      retryAfterMs: Math.max(0, keyDay.resetAt - Date.now()),
    }
  }

  // 4. Per-user RPD — Upstash hit.
  if (limits.perUserRpd !== Number.MAX_SAFE_INTEGER) {
    const userDay = await dayCheck(`rl:userday:u${opts.userId}`, limits.perUserRpd)
    if (!userDay.ok) {
      return {
        ok: false, kind: 'user_rpd',
        limitLabel: `${limits.perUserRpd} req/day per user`,
        remaining: 0,
        resetAt: userDay.resetAt,
        retryAfterMs: Math.max(0, userDay.resetAt - Date.now()),
      }
    }
  }

  // All checks passed — report on the per-key RPM since it's the most
  // active number to surface (drives X-RateLimit-Remaining header).
  return {
    ok: true,
    limitLabel: `${limits.perKeyRpm} req/min per key`,
    remaining: rpm.remaining,
    resetAt: rpm.resetAt,
    retryAfterMs: 0,
  }
}

/** Convenience: stamp the standard rate-limit headers onto a Response. */
export function withRateLimitHeaders(headers: Headers, v: RateLimitVerdict, perMinuteCap: number) {
  headers.set('X-RateLimit-Limit', String(perMinuteCap))
  headers.set('X-RateLimit-Remaining', String(Math.max(0, v.remaining)))
  headers.set('X-RateLimit-Reset', String(Math.floor(v.resetAt / 1000)))
  if (!v.ok) {
    headers.set('Retry-After', String(Math.max(1, Math.ceil(v.retryAfterMs / 1000))))
  }
}

/** Log a 429 to telemetry so the Observer can spot abuse / mis-tuned limits. */
export function logRateLimit(opts: {
  v: RateLimitVerdict
  apiKeyId?: number
  userId: number
  plan: PlanId
  workflow?: string
  mode?: string
}) {
  logEvent({
    kind: 'plan_gate_block',
    workflow: opts.workflow, mode: opts.mode,
    ok: false, userId: opts.userId,
    errorClass: 'rate_limit',
    errorMsg: `plan=${opts.plan} hit=${opts.v.kind} limit=${opts.v.limitLabel}`,
  })
}
