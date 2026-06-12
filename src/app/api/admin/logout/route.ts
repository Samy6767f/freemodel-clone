// POST/GET /api/admin/logout — destroys the admin session and redirects to /admin/login.
//
// Uses getBaseUrl() instead of new URL(path, req.url) — see /api/auth/logout
// for the explanation. Railway's proxy hides the public host behind
// x-forwarded-host; raw req.url is internal-only.

import { NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/session'
import { getBaseUrl } from '@/lib/url'

async function handle() {
  const sess = await getAdminSession()
  await sess.destroy()
  return NextResponse.redirect(`${getBaseUrl()}/admin/login`, { status: 303 })
}

export const POST = handle
export const GET = handle
