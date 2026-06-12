// POST /api/auth/login
// Body: { email, password }
// Validates the password against User.passwordHash and sets the session.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { verifyPassword } from '@/lib/crypto'
import { getUserSession } from '@/lib/session'
import { emailSchema, jsonError, jsonOk } from '@/lib/validate'
import { limiters } from '@/lib/rate-limit'

const schema = z.object({
  email:    emailSchema,
  password: z.string().min(1).max(200),
})

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const rl = await limiters.otpPerIp.limit(`login:${ip}`)
  if (!rl.success) return jsonError(429, 'Too many login attempts. Try again in a bit.')

  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid email or password format.')
  }

  const user = await prisma.user.findUnique({ where: { email: body.email } })

  // Surface a helpful message for accounts that signed up via Telegram/magic-link
  // and have never set a password — they need the forgot-password flow, not a
  // generic "invalid credentials" that makes them think they forgot their password.
  // This check MUST run before verifyPassword, which would return false for a
  // null hash and hit the generic !ok branch, making this branch unreachable.
  if (user && !user.passwordHash) {
    return jsonError(403, 'This account doesn\'t have a password yet. Use the reset link to set one.')
  }

  // Always perform the verify even if no user, to keep timing roughly even.
  const ok = verifyPassword(body.password, user?.passwordHash)
  if (!user || !ok) {
    return jsonError(401, 'Invalid email or password.')
  }
  if (user.isBanned) {
    return jsonError(403, 'Account suspended.')
  }

  const sess = await getUserSession()
  sess.userId = user.id
  sess.email = user.email
  await sess.save()

  return jsonOk({ ok: true })
}
