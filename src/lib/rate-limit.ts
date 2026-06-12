// Rate limiting. Uses Upstash Redis if configured; otherwise an in-memory
// fallback that's good enough for single-instance dev/staging.
//
// Three buckets:
//   • per-key:  proxy calls per minute (default 60)
//   • per-ip:   OTP requests per hour (anti email bombing)
//   • global:   admin login attempts per hour

import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import { env, features } from './env'

type LimiterShape = {
  limit: (key: string) => Promise<{ success: boolean; remaining: number; reset: number }>
}

function memoryLimiter(maxPerWindow: number, windowMs: number): LimiterShape {
  const hits = new Map<string, { count: number; resetAt: number }>()
  return {
    async limit(key: string) {
      const now = Date.now()
      const rec = hits.get(key)
      if (!rec || rec.resetAt < now) {
        hits.set(key, { count: 1, resetAt: now + windowMs })
        return { success: true, remaining: maxPerWindow - 1, reset: now + windowMs }
      }
      rec.count++
      const ok = rec.count <= maxPerWindow
      return { success: ok, remaining: Math.max(0, maxPerWindow - rec.count), reset: rec.resetAt }
    },
  }
}

let redis: Redis | null = null
if (features.redis) {
  redis = new Redis({ url: env.upstashRedisUrl, token: env.upstashRedisToken })
}

function build(prefix: string, max: number, windowSec: number): LimiterShape {
  if (redis) {
    return new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(max, `${windowSec} s`),
      prefix: `fm:${prefix}`,
      analytics: false,
    })
  }
  return memoryLimiter(max, windowSec * 1000)
}

export const limiters = {
  // 60 proxy requests per key per minute.
  proxyPerKey:  build('proxy_key',  60, 60),
  // 5 OTP requests per email per hour.
  otpPerEmail:  build('otp_email',   5, 3600),
  // 20 OTP requests per IP per hour.
  otpPerIp:     build('otp_ip',     20, 3600),
  // 10 admin login attempts per hour total.
  adminAttempt: build('admin_login',10, 3600),
}
