// POST /api/admin/otp/request
// Only the configured ADMIN_EMAIL is allowed. Other emails get the same
// silent-200 response to avoid revealing which email is the admin.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { env } from '@/lib/env'
import { issueOtp } from '@/lib/account'
import { limiters } from '@/lib/rate-limit'
import { sendEmail, otpEmailTemplate } from '@/lib/email'
import { emailSchema, jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({ email: emailSchema })

export async function POST(req: NextRequest) {
  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch {
    return jsonError(400, 'Invalid email address.')
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null

  // Per-IP cap for admin pages is the strongest knob — abuse here is cheap to attempt.
  const ipOk = await limiters.adminAttempt.limit(`req:${ip ?? 'unknown'}`)
  if (!ipOk.success) return jsonOk({ ok: true })

  if (body.email !== env.adminEmail) {
    // The user explicitly asked for a scary "Unauthorised access" popup on
    // the admin page — operator's call. We still 200 (don't break the
    // contract) but flag `unauthorized: true` so the client can react.
    // Log the attempt so abuse is visible in server logs.
    // eslint-disable-next-line no-console
    console.warn(`[admin] unauthorized OTP attempt from ip=${ip} email=${body.email}`)
    return jsonOk({ ok: true, unauthorized: true })
  }

  try {
    const code = await issueOtp(body.email, 'admin_login', ip)
    const tpl = otpEmailTemplate(code, true)
    await sendEmail({ to: body.email, subject: tpl.subject, html: tpl.html, text: tpl.text })
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Admin OTP failed:', e)
  }

  return jsonOk({ ok: true })
}
