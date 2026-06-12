// POST /api/billing/crypto/webhook
// NOWPayments IPN callback. Verifies HMAC-SHA512 and credits the user on
// payment_status == "finished". This route MUST be public (no auth) so
// NOWPayments can hit it. The signature is the only proof of authenticity.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyIpnSignature } from '@/lib/nowpayments'
import { applyPaidTopup } from '@/lib/billing-effects'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  const sig = req.headers.get('x-nowpayments-sig') ?? req.headers.get('X-NOWPAYMENTS-SIG') ?? ''

  if (!sig || !verifyIpnSignature(raw, sig)) {
    return new Response(JSON.stringify({ status: 'invalid_signature' }), {
      status: 400, headers: { 'content-type': 'application/json' },
    })
  }

  let payload: any
  try { payload = JSON.parse(raw) } catch {
    return new Response('bad json', { status: 400 })
  }

  const status = String(payload?.payment_status ?? '')
  const paymentId = String(payload?.payment_id ?? '')
  const orderId = String(payload?.order_id ?? '')

  if (!paymentId) {
    return new Response(JSON.stringify({ status: 'missing_payment_id' }), { status: 400 })
  }

  // Locate the pending transaction by externalId (= payment_id).
  const tx = await prisma.billingTransaction.findUnique({ where: { externalId: paymentId } })
  if (!tx) {
    // Not one of ours — return 200 so NOWPayments stops retrying.
    return new Response(JSON.stringify({ status: 'unknown_order', orderId }), { status: 200 })
  }

  // We accept "finished" as the terminal success state. Other intermediate
  // values are noted but don't credit yet.
  if (status === 'finished') {
    // Use an interactive transaction so the status check and the credit happen
    // atomically. If a concurrent webhook delivery already flipped the row to
    // 'completed', updateMany returns count=0 and we abort without touching the
    // user balance — preventing double-credit when NOWPayments retries on 2xx.
    class AlreadyCompletedError extends Error {}
    let alreadyDone = false
    try {
      await prisma.$transaction(async (prismaTx) => {
        const updated = await prismaTx.billingTransaction.updateMany({
          where: { id: tx.id, status: 'pending' },
          data: { status: 'completed', completedAt: new Date(), note: tx.note ?? null },
        })
        if (updated.count === 0) throw new AlreadyCompletedError()
        await prismaTx.user.update({
          where: { id: tx.userId },
          data: { balanceCents: { increment: tx.amountCents } },
        })
      })
    } catch (e) {
      if (e instanceof AlreadyCompletedError) {
        alreadyDone = true
      } else {
        throw e
      }
    }
    if (alreadyDone) {
      return new Response(JSON.stringify({ status: 'already_completed' }), { status: 200 })
    }
    // Plan auto-upgrade + referral payout side-effects (separate from the
    // money credit so a failure here can't roll back the credit).
    await applyPaidTopup(tx.userId, tx.amountCents).catch((e) => {
      console.error('applyPaidTopup failed:', e)
    })
    return new Response(JSON.stringify({ status: 'credited' }), { status: 200 })
  }

  if (status === 'failed' || status === 'expired' || status === 'refunded') {
    await prisma.billingTransaction.update({
      where: { id: tx.id },
      data: { status: status === 'refunded' ? 'completed' : 'failed', completedAt: new Date() },
    })
  }

  return new Response(JSON.stringify({ status: 'ack', payment_status: status }), { status: 200 })
}
