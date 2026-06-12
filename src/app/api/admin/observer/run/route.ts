// POST /api/admin/observer/run — admin button: kick off an Observer cycle now.
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { runObserverCycle } from '@/lib/observer'

export async function POST() {
  try {
    await requireAdminApi()
    const report = await runObserverCycle('manual', 6)
    return Response.json({ ok: true, report })
  } catch (e) {
    return errorResponse(e)
  }
}

export const runtime = 'nodejs'
export const maxDuration = 30
