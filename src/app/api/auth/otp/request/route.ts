// POST /api/auth/otp/request
// Body: { email, referralCode? }
// Always returns 200 (even on rate limit / missing email) so we never leak
// which addresses exist in our user table.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { issueOtp } from '@/lib/account'
import { limiters } from '@/lib/rate-limit'
import { sendEmail, otpEmailTemplate } from '@/lib/email'
import { emailSchema, jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({
  email: emailSchema,
  referralCode: z.string().max(32).optional(),
})

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch (e: any) {
    return jsonError(400, 'Invalid email address.')
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null

  // Rate-limit before we hit the DB.
  const ipOk = await limiters.otpPerIp.limit(`req:${ip ?? 'unknown'}`)
  const emOk = await limiters.otpPerEmail.limit(`req:${body.email}`)
  if (!ipOk.success || !emOk.success) {
    // Silent success to avoid leaking activity. Still 200.
    return jsonOk({ ok: true })
  }

  try {
    const code = await issueOtp(body.email, 'user_login', ip)
    const tpl = otpEmailTemplate(code, false)
    await sendEmail({ to: body.email, subject: tpl.subject, html: tpl.html, text: tpl.text })
  } catch (e) {
    // Log server-side, but still respond ok so we don't reveal failures.
    // eslint-disable-next-line no-console
    console.error('OTP request failed:', e)
  }

  return jsonOk({ ok: true })
}
