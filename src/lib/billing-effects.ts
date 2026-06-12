// Side-effects that run after any *paid* top-up confirms (crypto webhook,
// UPI admin approval). Kept separate from the money-credit transaction so a
// failure here doesn't roll back the user's balance increase.
//
// Two side-effects:
//   1. Increment user.lifetimePaidCents and auto-upgrade their plan tier.
//   2. Pay out the referral bonus to BOTH sides if this is the user's first
//      paid top-up and they were referred. (Stop crediting referrals on
//      signup — was the previous behaviour. The Referral row is created
//      with creditedCents=0 at signup; we flip it here.)

import { prisma } from './db'
import { planFor } from './plans'
import { referralBonusCents } from './account'

export async function applyPaidTopup(userId: number, paidAmountCents: number): Promise<void> {
  if (paidAmountCents <= 0) return

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, plan: true, lifetimePaidCents: true, email: true },
  })
  if (!user) return

  const newLifetime = user.lifetimePaidCents + paidAmountCents
  const newPlan = planFor(newLifetime)
  const planChanged = newPlan.id !== user.plan

  // Look for a pending referral (creditedCents=0) tied to this user.
  const pending = await prisma.referral.findUnique({
    where: { refereeUserId: userId },
  })
  const shouldPayReferral = pending && pending.creditedCents === 0

  const bonus = referralBonusCents()

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        lifetimePaidCents: newLifetime,
        ...(planChanged ? { plan: newPlan.id } : {}),
      },
    })

    if (shouldPayReferral && pending) {
      await tx.referral.update({
        where: { id: pending.id },
        data: { creditedCents: bonus },
      })
      await tx.user.update({
        where: { id: pending.referrerUserId },
        data: { balanceCents: { increment: bonus } },
      })
      await tx.user.update({
        where: { id: userId },
        data: { balanceCents: { increment: bonus } },
      })
      await tx.billingTransaction.createMany({
        data: [
          {
            userId: pending.referrerUserId,
            kind: 'referral',
            status: 'completed',
            amountCents: bonus,
            note: `Referral cashed in: ${user.email}`,
            completedAt: new Date(),
          },
          {
            userId,
            kind: 'referral',
            status: 'completed',
            amountCents: bonus,
            note: 'Referral signup bonus (unlocked on first top-up)',
            completedAt: new Date(),
          },
        ],
      })
    }
  })
}
