// POST /api/auth/forgot-password
// Body: { email }
//
// Delivery strategy (in order of preference):
//   1. If the user has verified Telegram → send the OTP code to their chat.
//   2. Else if TELEGRAM_ADMIN_CHAT_ID is set → ping admin with the code +
//      user's email so admin can forward via WhatsApp/SMS/etc.
//   3. Else fall back to Resend email (silently fails on free tier without
//      a verified domain).
//
// Always returns 200 OK regardless of whether the email exists or any
// delivery worked — avoids leaking which emails are registered.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { env, features } from '@/lib/env'
import { issueOtp } from '@/lib/account'
import { limiters } from '@/lib/rate-limit'
import { sendEmail } from '@/lib/email'
import { sendTelegramMessage } from '@/lib/telegram'
import { emailSchema, jsonOk, jsonError } from '@/lib/validate'

const schema = z.object({ email: emailSchema })

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid email.')
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
  const ipOk    = await limiters.otpPerIp.limit(`reset:${ip ?? 'unknown'}`)
  const emailOk = await limiters.otpPerEmail.limit(`reset:${body.email}`)
  if (!ipOk.success || !emailOk.success) {
    return jsonOk({ ok: true })
  }

  const user = await prisma.user.findUnique({ where: { email: body.email } })
  if (!user) return jsonOk({ ok: true })

  const code = await issueOtp(body.email, 'password_reset', ip)

  // ── Delivery ─────────────────────────────────────────────
  // Priority 1: user's own Telegram (the whole point of verification).
  if (features.telegram && user.telegramChatId) {
    await sendTelegramMessage(
      user.telegramChatId,
      `🛡 *Achilles password reset code*\n\n\`${code}\`\n\nValid for 10 minutes. Paste it at the reset page. If you didn't ask for this, ignore — your account is safe.`,
    ).catch((e) => console.error('telegram user-chat send failed:', e))
    return jsonOk({ ok: true })
  }

  // Priority 2: admin Telegram — admin manually relays.
  if (features.telegram && env.telegramAdminChatId) {
    await sendTelegramMessage(
      env.telegramAdminChatId,
      `🆘 *Password reset requested*\n\nUser: \`${user.email}\`\nCode: \`${code}\` (10-min TTL)\n\nUser hasn't verified Telegram yet — forward this code to them manually.`,
    ).catch((e) => console.error('telegram admin-chat send failed:', e))
    return jsonOk({ ok: true })
  }

  // Priority 3: Resend (almost certainly silent-fails on free tier without
  // a verified domain — kept as a last-resort path).
  try {
    const tpl = passwordResetEmailTemplate(code)
    await sendEmail({ to: body.email, subject: tpl.subject, html: tpl.html, text: tpl.text })
  } catch (e) {
    console.error('forgot-password send failed:', e)
  }

  return jsonOk({ ok: true })
}

function passwordResetEmailTemplate(code: string) {
  const subject = `Password reset code: ${code}`
  const text =
    `Your Achilles password reset code is:\n\n` +
    `   ${code}\n\n` +
    `It expires in 10 minutes. If you didn't request this, you can ignore this email.`
  const html = `
    <div style="font-family: ui-sans-serif, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <div style="font-size: 12px; letter-spacing: 2px; color: #c0392b; font-family: ui-monospace, monospace;">ACHILLES</div>
      <h2 style="margin: 8px 0 16px 0;">Password reset</h2>
      <p style="color: #555;">Enter this code to set a new password:</p>
      <div style="font-size: 32px; letter-spacing: 6px; font-family: ui-monospace, monospace; background: #f4f4f5; padding: 16px 24px; border-radius: 8px; text-align: center; margin: 16px 0;">
        ${code}
      </div>
      <p style="color: #999; font-size: 14px;">Expires in 10 minutes. If you didn't request this, you can ignore this email.</p>
    </div>
  `
  return { subject, html, text }
}
