// Helpers that wrap DB writes for OTPs and API keys so the routes stay slim.

import { prisma } from './db'
import { generateApiKey, generateOtp, pepperedHash } from './crypto'
import { env } from './env'

const OTP_TTL_MS = 10 * 60 * 1000

export async function issueOtp(email: string, purpose: 'user_login' | 'admin_login' | 'signup' | 'password_reset', ip: string | null) {
  const code = generateOtp()
  const codeHash = pepperedHash(code)
  await prisma.otpCode.create({
    data: {
      email: email.toLowerCase(),
      codeHash,
      purpose,
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
      ip: ip ?? undefined,
    },
  })
  return code
}

export async function consumeOtp(email: string, purpose: 'user_login' | 'admin_login' | 'signup' | 'password_reset', code: string): Promise<{ ok: boolean; reason?: string }> {
  const lowered = email.toLowerCase()
  const codeHash = pepperedHash(code)

  // Latest unused OTP for this email + purpose.
  const otp = await prisma.otpCode.findFirst({
    where: { email: lowered, purpose, usedAt: null },
    orderBy: { createdAt: 'desc' },
  })
  if (!otp) return { ok: false, reason: 'No code requested. Send a new one.' }
  if (otp.expiresAt < new Date()) return { ok: false, reason: 'Code expired. Send a new one.' }
  if (otp.attempts >= 5) return { ok: false, reason: 'Too many attempts. Send a new code.' }

  if (otp.codeHash !== codeHash) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } })
    return { ok: false, reason: 'Incorrect code.' }
  }

  await prisma.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } })
  return { ok: true }
}

export async function mintApiKey(userId: number, label?: string) {
  const { plain, prefix, hash } = generateApiKey()
  const row = await prisma.apiKey.create({
    data: { userId, prefix, hash, label },
  })
  return { id: row.id, plain, prefix, label: row.label, createdAt: row.createdAt }
}

/** Best-effort signup bonus: only apply once per user. Wrapped in a transaction
 *  with the user-create flow upstream. */
export function signupBonusCents(): number {
  return env.signupBonusCents
}

export function referralBonusCents(): number {
  return env.referralBonusCents
}
