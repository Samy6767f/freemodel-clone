// POST /api/admin/payments/[id]/reject — mark a pending payment as failed.
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

export async function POST(_: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()
    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')

    const tx = await prisma.billingTransaction.findUnique({ where: { id } })
    if (!tx) return jsonError(404, 'Not found')
    if (tx.status !== 'pending') return jsonError(400, `Already ${tx.status}`)

    await prisma.billingTransaction.update({
      where: { id },
      data: { status: 'failed', completedAt: new Date(), note: `${tx.note ?? ''} [rejected by admin]`.trim() },
    })

    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
