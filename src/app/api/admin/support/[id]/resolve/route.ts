// POST /api/admin/support/[id]/resolve — mark a support message resolved.
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

export async function POST(_: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()
    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')
    await prisma.supportMessage.update({
      where: { id },
      data: { status: 'resolved', resolvedAt: new Date() },
    })
    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
