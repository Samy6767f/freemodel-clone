// POST /api/auth/magic
// Consumes a magic-link token. If valid + unused + unexpired, signs the user
// in. Auto-creates the user row with signup bonus on first use.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { pepperedHash } from '@/lib/crypto'
import { generateReferralCode } from '@/lib/crypto'
import { env } from '@/lib/env'
import { getUserSession } from '@/lib/session'
import { jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({ token: z.string().min(20).max(200) })

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid token.')
  }

  const codeHash = pepperedHash(`magic:${body.token}`)
  const otp = await prisma.otpCode.findFirst({
    where: { codeHash, purpose: 'magic_link' },
    orderBy: { createdAt: 'desc' },
  })
  if (!otp)              return jsonError(400, 'Link not found or already used.')
  if (otp.usedAt)        return jsonError(400, 'Link already used.')
  if (otp.expiresAt < new Date()) return jsonError(400, 'Link expired.')

  // Atomic: mark used + upsert user.
  const [, user] = await prisma.$transaction([
    prisma.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } }),
    prisma.user.upsert({
      where: { email: otp.email },
      update: {},
      create: {
        email: otp.email,
        referralCode: generateReferralCode(),
        balanceCents: env.signupBonusCents,
      },
    }),
  ])

  if (user.isBanned) return jsonError(403, 'Account suspended.')

  const sess = await getUserSession()
  sess.userId = user.id
  sess.email = user.email
  await sess.save()

  return jsonOk({ ok: true })
}
