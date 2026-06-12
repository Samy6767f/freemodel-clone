// GET /api/cron/observer — Vercel cron target.
//
// Vercel signs cron requests with the CRON_SECRET env var (or the
// authorization header `Bearer ${CRON_SECRET}` set in vercel.json crons
// section). We accept either that, or a manual hit from admin
// (rare — usually use /api/admin/observer/run instead).

import { NextRequest } from 'next/server'
import { runObserverCycle } from '@/lib/observer'

export async function GET(req: NextRequest) {
  // Vercel cron sets this header automatically when CRON_SECRET is configured.
  const auth = req.headers.get('authorization') ?? ''
  const secret = process.env.CRON_SECRET ?? ''
  if (secret && auth !== `Bearer ${secret}`) {
    return new Response('forbidden', { status: 403 })
  }

  const report = await runObserverCycle('periodic', 6)
  return Response.json({ ok: true, summary: report.summary })
}

export const runtime = 'nodejs'
export const maxDuration = 30
