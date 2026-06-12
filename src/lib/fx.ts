// FX rate (USD → INR) for the UPI flow. Caches in memory for 1 hour.
//
// Source: open.er-api.com — free, no key. We don't crash on failure, we just
// fall back to env.INR_FALLBACK_RATE. Pure aesthetics for the UPI button price.

import { env } from './env'

let cached: { rate: number; expiresAt: number } | null = null

export async function getInrRate(): Promise<number> {
  const now = Date.now()
  if (cached && cached.expiresAt > now) return cached.rate

  try {
    const resp = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' })
    const json: any = await resp.json()
    const rate = Number(json?.rates?.INR)
    if (Number.isFinite(rate) && rate > 0) {
      cached = { rate, expiresAt: now + 60 * 60 * 1000 }
      return rate
    }
  } catch {
    // fall through
  }

  return env.inrFallbackRate
}
