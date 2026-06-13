// POST /api/admin/patches/[id]/reject — mark a pending patch as rejected.
import { NextRequest } from 'next/server'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { jsonOk, jsonError } from '@/lib/validate'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()

    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')

    const patch = await prisma.pendingPatch.findUnique({ where: { id } })
    if (!patch) return jsonError(404, 'Patch not found')
    if (patch.status !== 'pending') return jsonError(400, `Already ${patch.status}`)

    // Optional reason from request body
    let reason: string | undefined
    try {
      const body = await req.json() as { reason?: string }
      reason = body.reason?.slice(0, 300)
    } catch { /* body is optional */ }

    await prisma.pendingPatch.update({
      where: { id },
      data: {
        status:         'rejected',
        rejectedReason: reason ?? 'Rejected by admin',
      },
    })

    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
