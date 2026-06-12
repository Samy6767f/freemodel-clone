// POST /api/admin/payments/[id]/approve — approve a pending UPI payment.
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { applyPaidTopup } from '@/lib/billing-effects'
import { jsonError, jsonOk } from '@/lib/validate'

export async function POST(_: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()
    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')

    const tx = await prisma.billingTransaction.findUnique({ where: { id } })
    if (!tx) return jsonError(404, 'Not found')
    if (tx.kind !== 'upi') return jsonError(400, 'Only UPI requires manual approval')

    // Atomic check-then-update: if the row is no longer 'pending' (concurrent
    // approval or prior run), updateMany returns count=0 and we skip the credit,
    // preventing a double-credit race.
    class AlreadyProcessedError extends Error {}
    let alreadyDone = false
    try {
      await prisma.$transaction(async (prismaTx) => {
        const updated = await prismaTx.billingTransaction.updateMany({
          where: { id, status: 'pending' },
          data: { status: 'completed', completedAt: new Date() },
        })
        if (updated.count === 0) throw new AlreadyProcessedError()
        await prismaTx.user.update({
          where: { id: tx.userId },
          data: { balanceCents: { increment: tx.amountCents } },
        })
      })
    } catch (e) {
      if (e instanceof AlreadyProcessedError) alreadyDone = true
      else throw e
    }
    if (alreadyDone) return jsonError(400, `Already ${tx.status}`)

    // Plan auto-upgrade + referral payout side-effects.
    await applyPaidTopup(tx.userId, tx.amountCents).catch((e) => {
      console.error('applyPaidTopup failed:', e)
    })

    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
