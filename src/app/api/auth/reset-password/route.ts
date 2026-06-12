// POST /api/auth/reset-password
// Body: { email, code, newPassword }
// Consumes the password_reset OTP, updates passwordHash, signs the user in.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { hashPassword, verifyPassword } from '@/lib/crypto'
import { consumeOtp } from '@/lib/account'
import { getUserSession } from '@/lib/session'
import { emailSchema, otpCodeSchema, jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({
  email:       emailSchema,
  code:        otpCodeSchema,
  newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(200),
})

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch (e: any) {
    return jsonError(400, e?.errors?.[0]?.message ?? 'Invalid reset data.')
  }

  // Look up the user FIRST so we can compare against their existing password
  // before burning the OTP. (If we consumed the OTP and then rejected the
  // reset for being a reused password, the user would need to request a new
  // code from scratch — annoying.)
  const user = await prisma.user.findUnique({ where: { email: body.email } })
  if (!user) return jsonError(400, 'No account for this email.')
  if (user.isBanned) return jsonError(403, 'Account suspended.')

  // Block reusing the same password. If the user has no hash on file (legacy
  // OTP-only account setting one for the first time), this naturally passes.
  if (user.passwordHash && verifyPassword(body.newPassword, user.passwordHash)) {
    return jsonError(400, 'New password must be different from your current password.')
  }

  // Now safe to consume the OTP — past this point all checks have passed.
  const consumed = await consumeOtp(body.email, 'password_reset', body.code)
  if (!consumed.ok) return jsonError(400, consumed.reason ?? 'Invalid code.')

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: hashPassword(body.newPassword) },
  })

  const sess = await getUserSession()
  sess.userId = user.id
  sess.email = user.email
  await sess.save()

  return jsonOk({ ok: true })
}
