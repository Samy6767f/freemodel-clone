// POST /api/admin/otp/verify
// Sets the admin session cookie if the email matches ADMIN_EMAIL and the code
// is valid. Also ensures the user row exists and isAdmin=true.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { env } from '@/lib/env'
import { consumeOtp } from '@/lib/account'
import { getAdminSession } from '@/lib/session'
import { generateReferralCode } from '@/lib/crypto'
import { emailSchema, jsonError, jsonOk, otpCodeSchema } from '@/lib/validate'

const schema = z.object({ email: emailSchema, code: otpCodeSchema })

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid email or code.')
  }

  if (body.email !== env.adminEmail) {
    return jsonError(400, 'Not authorized.')
  }

  const res = await consumeOtp(body.email, 'admin_login', body.code)
  if (!res.ok) return jsonError(400, res.reason ?? 'Invalid code.')

  // Ensure admin user exists.
  const user = await prisma.user.upsert({
    where: { email: body.email },
    update: { isAdmin: true },
    create: {
      email: body.email,
      isAdmin: true,
      referralCode: generateReferralCode(),
      name: 'Admin',
    },
  })

  const sess = await getAdminSession()
  sess.email = user.email
  sess.loggedInAt = Date.now()
  await sess.save()

  return jsonOk({ ok: true })
}
