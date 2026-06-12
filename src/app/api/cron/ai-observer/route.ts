// GET /api/cron/ai-observer
//
// Called by Railway's cron scheduler every 6 hours.
// Also starts the in-process infinite loop on first call so the observer
// keeps running even if Railway's cron misfires.
//
// Railway cron: add `*/360 * * * *` in railway.toml or the dashboard.
// Set CRON_SECRET in Railway env vars for security.

import { NextRequest } from 'next/server'
import { runAiObserverCycle, startAiObserverLoop } from '@/lib/aiObserver'

// Start the self-sustaining loop when this module is first loaded.
// On Railway (always-on service), this keeps the observer running between cron ticks.
startAiObserverLoop()

export async function GET(req: NextRequest) {
  // Validate cron secret
  const secret = process.env.CRON_SECRET ?? ''
  const auth   = req.headers.get('authorization') ?? ''
  if (secret && auth !== `Bearer ${secret}`) {
    return new Response('forbidden', { status: 403 })
  }

  // Run a cycle immediately (in addition to the background loop)
  try {
    await runAiObserverCycle()
    return Response.json({ ok: true, message: 'AI Observer cycle complete' })
  } catch (e) {
    const msg = (e as Error).message ?? String(e)
    console.error('[ai-observer cron] Cycle failed:', msg)
    return Response.json({ ok: false, error: msg.slice(0, 300) }, { status: 500 })
  }
}

export const runtime    = 'nodejs'
export const dynamic    = 'force-dynamic'
export const maxDuration = 300   // 5 min — GitHub + LLM calls can be slow
