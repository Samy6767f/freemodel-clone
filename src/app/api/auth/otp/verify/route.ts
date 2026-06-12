// POST /api/auth/otp/verify
// Body: { email, code, referralCode? }
// On success: creates the user if new (+signup bonus + referral if code valid),
// sets the session cookie, returns { ok: true, newUser, balanceCents }.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { env } from '@/lib/env'
import { consumeOtp, signupBonusCents } from '@/lib/account'
import { generateReferralCode } from '@/lib/crypto'
import { getUserSession } from '@/lib/session'
import { emailSchema, jsonError, jsonOk, otpCodeSchema } from '@/lib/validate'

const schema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
  referralCode: z.string().max(32).optional(),
})

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid email or code format.')
  }

  const result = await consumeOtp(body.email, 'user_login', body.code)
  if (!result.ok) return jsonError(400, result.reason ?? 'Invalid code.')

  // Lookup or create the user.
  let user = await prisma.user.findUnique({ where: { email: body.email } })
  let newUser = false

  if (!user) {
    newUser = true
    // Try to find the referrer (best-effort).
    let referrer: { id: number } | null = null
    if (body.referralCode) {
      referrer = await prisma.user.findUnique({
        where: { referralCode: body.referralCode.trim() },
        select: { id: true },
      })
    }

    // Allocate a unique referral code with a few retries.
    let referralCode = generateReferralCode()
    for (let i = 0; i < 5; i++) {
      const taken = await prisma.user.findUnique({ where: { referralCode } })
      if (!taken) break
      referralCode = generateReferralCode()
    }

    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: body.email,
          referralCode,
          balanceCents: signupBonusCents(),
          isAdmin: body.email === env.adminEmail,
        },
      })

      if (signupBonusCents() > 0) {
        await tx.billingTransaction.create({
          data: {
            userId: created.id,
            kind: 'signup_bonus',
            status: 'completed',
            amountCents: signupBonusCents(),
            note: 'Welcome bonus',
            completedAt: new Date(),
          },
        })
      }

      // Referral — DON'T pay the bonus on signup. Just record the relationship.
      // applyPaidTopup() (lib/billing-effects.ts) cashes it in for both sides
      // the first time the referee makes a paid top-up. This prevents free-trial
      // farming while still rewarding the referrer when a real customer arrives.
      if (referrer && referrer.id !== created.id) {
        await tx.referral.create({
          data: {
            referrerUserId: referrer.id,
            refereeUserId: created.id,
            code: body.referralCode!,
            creditedCents: 0,  // 0 = pending; flips to bonus on first paid top-up
          },
        })
      }

      return created
    })
  }

  // Set session cookie.
  const sess = await getUserSession()
  sess.userId = user.id
  sess.email = user.email
  await sess.save()

  return jsonOk({ ok: true, newUser, balanceCents: user.balanceCents })
}
