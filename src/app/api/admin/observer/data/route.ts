// GET /api/admin/observer/data — fetch latest reports + live model health
// for the /admin/observer dashboard.

import { requireAdminApi, errorResponse } from '@/lib/auth'
import { getRecentReports } from '@/lib/observer'
import { getAllModelHealth } from '@/lib/telemetry'

export async function GET() {
  try {
    await requireAdminApi()
    const [reports, health] = await Promise.all([
      getRecentReports(8),
      getAllModelHealth(6 * 60 * 60 * 1000),
    ])
    return Response.json({ reports, health })
  } catch (e) {
    return errorResponse(e)
  }
}

export const runtime = 'nodejs'
