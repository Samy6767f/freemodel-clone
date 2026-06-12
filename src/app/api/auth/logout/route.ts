// POST/GET /api/auth/logout — destroys the user session and redirects to /goodbye.
//
// Important: behind Railway/Vercel proxies, NextRequest.url is the *internal*
// URL (e.g. http://0.0.0.0:8080/api/auth/logout) — using new URL('/goodbye',
// req.url) would redirect to internal-host:8080/goodbye. Use getBaseUrl()
// instead, which reads x-forwarded-host / x-forwarded-proto so we always
// build a public URL.

import { NextResponse } from 'next/server'
import { getUserSession } from '@/lib/session'
import { getBaseUrl } from '@/lib/url'

async function handle() {
  const sess = await getUserSession()
  await sess.destroy()
  return NextResponse.redirect(`${getBaseUrl()}/goodbye`, { status: 303 })
}

export const POST = handle
export const GET = handle
