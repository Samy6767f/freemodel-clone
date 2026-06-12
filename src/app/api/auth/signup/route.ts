// POST /api/auth/signup
// Body: { email, password, captchaToken, referralCode? }
// - Verifies Turnstile token
// - Validates password (≥8 chars)
// - Creates user with signup bonus + scrypt-hashed password
// - Stores pending referral row (paid out on first top-up)
// - Sets session cookie + returns ok

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { env } from '@/lib/env'
import { hashPassword, generateReferralCode } from '@/lib/crypto'
import { signupBonusCents } from '@/lib/account'
import { verifyRecaptcha } from '@/lib/recaptcha'
import { getUserSession } from '@/lib/session'
import { emailSchema, jsonError, jsonOk } from '@/lib/validate'
import { limiters } from '@/lib/rate-limit'

const schema = z.object({
  email:         emailSchema,
  password:      z.string().min(8, 'Password must be at least 8 characters.').max(200),
  captchaToken:  z.string().optional(),
  referralCode:  z.string().max(32).optional(),
})

export async function POST(req: NextRequest) {
  // Rate-limit signup by IP — captcha is the strong gate but rate-limit gives
  // us a cheap second layer if the captcha is misconfigured.
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const rl = await limiters.otpPerIp.limit(`signup:${ip}`)
  if (!rl.success) return jsonError(429, 'Too many signups from this network. Try again later.')

  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch (e: any) {
    return jsonError(400, e?.errors?.[0]?.message ?? 'Invalid signup data.')
  }

  // Captcha first — cheapest reject. v3 returns a score 0-1; we reject
  // below the configured threshold.
  const captcha = await verifyRecaptcha(body.captchaToken, 'signup', ip)
  if (!captcha.ok) return jsonError(400, captcha.error ?? 'Captcha failed.')

  // Email uniqueness.
  const existing = await prisma.user.findUnique({ where: { email: body.email } })
  if (existing) {
    return jsonError(409, 'An account with this email already exists. Try signing in.')
  }

  // Resolve referrer if a code was provided.
  let referrerId: number | null = null
  if (body.referralCode) {
    const r = await prisma.user.findUnique({
      where: { referralCode: body.referralCode.trim() },
      select: { id: true },
    })
    if (r) referrerId = r.id
  }

  // Unique referral code for the new user.
  let referralCode = generateReferralCode()
  for (let i = 0; i < 5; i++) {
    const taken = await prisma.user.findUnique({ where: { referralCode } })
    if (!taken) break
    referralCode = generateReferralCode()
  }

  const passwordHash = hashPassword(body.password)

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: body.email,
        passwordHash,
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

    if (referrerId && referrerId !== created.id) {
      await tx.referral.create({
        data: {
          referrerUserId: referrerId,
          refereeUserId: created.id,
          code: body.referralCode!,
          creditedCents: 0,  // unlocked on first paid top-up
        },
      })
    }

    return created
  })

  const sess = await getUserSession()
  sess.userId = user.id
  sess.email = user.email
  await sess.save()

  return jsonOk({ ok: true, balanceCents: user.balanceCents })
}
