// Resolve the public base URL for display + outbound webhook callbacks.
//
// Priority:
//   1. APP_URL env var (set in Vercel for the deployed domain — required for
//      server-to-server callbacks that can't read request headers, such as
//      the NOWPayments IPN URL we register at invoice creation time).
//   2. Request headers — `x-forwarded-host` + `x-forwarded-proto` (set by
//      Vercel and most reverse proxies) — used as a fallback for things that
//      only need to display "where am I served from", so dashboards don't
//      show `localhost` when APP_URL isn't set.
//   3. Hard fallback: http://localhost:3000 for local dev.

import { headers } from 'next/headers'
import { env } from './env'

export function getBaseUrl(): string {
  // Server components get to peek at headers.
  try {
    const h = headers()
    const host =
      h.get('x-forwarded-host') ??
      h.get('host') ??
      ''
    const proto =
      h.get('x-forwarded-proto') ??
      (host.includes('localhost') ? 'http' : 'https')
    if (host) return `${proto}://${host}`
  } catch {
    // headers() throws outside a request context — fall through.
  }
  if (env.appUrl) return env.appUrl.replace(/\/$/, '')
  return 'http://localhost:3000'
}
