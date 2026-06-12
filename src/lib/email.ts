// Email delivery. Resend by default; falls back to console logging if no key
// is configured so OTP login still works in local dev without sign-up to a SaaS.

import { Resend } from 'resend'
import { env, features } from './env'

const resend = features.email ? new Resend(env.resendApiKey) : null

export type EmailKind = 'user_otp' | 'admin_otp' | 'payment_confirmed' | 'low_balance'

export async function sendEmail(opts: {
  to: string
  subject: string
  html: string
  text?: string
}): Promise<void> {
  if (!resend) {
    // Dev fallback so the OTP flow can be tested without a real provider.
    // eslint-disable-next-line no-console
    console.log('\n────────── DEV EMAIL (no RESEND_API_KEY set) ──────────')
    console.log(`To:      ${opts.to}`)
    console.log(`Subject: ${opts.subject}`)
    console.log(`Body:\n${opts.text ?? opts.html}`)
    console.log('───────────────────────────────────────────────────────\n')
    return
  }

  const { error } = await resend.emails.send({
    from: env.emailFrom,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
  })
  if (error) {
    throw new Error(`Resend send failed: ${error.message}`)
  }
}

export function otpEmailTemplate(code: string, isAdmin: boolean): { subject: string; html: string; text: string } {
  const label = isAdmin ? 'Admin login' : 'Login'
  const subject = `${label} code: ${code}`
  const text =
    `Your ${isAdmin ? 'admin' : ''} login code is:\n\n` +
    `   ${code}\n\n` +
    `It expires in 10 minutes. If you didn't request this, ignore this email.`
  const html = `
    <div style="font-family: ui-sans-serif, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <div style="font-size: 12px; letter-spacing: 2px; color: #c0392b; font-family: ui-monospace, monospace;">ACHILLES</div>
      <h2 style="margin: 8px 0 16px 0;">${label} code</h2>
      <p style="color: #555;">Enter this code on the login page:</p>
      <div style="font-size: 32px; letter-spacing: 6px; font-family: ui-monospace, monospace; background: #f4f4f5; padding: 16px 24px; border-radius: 8px; text-align: center; margin: 16px 0;">
        ${code}
      </div>
      <p style="color: #999; font-size: 14px;">Expires in 10 minutes. If you didn't request this, you can ignore this email.</p>
    </div>
  `
  return { subject, html, text }
}
