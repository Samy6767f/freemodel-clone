// Google reCAPTCHA v3 server-side verification.
//
// v3 is invisible to the user — no widget, no checkbox. The client just
// calls grecaptcha.execute() at submit time and gets a token. We POST that
// token to Google's siteverify endpoint and Google returns a score 0.0-1.0
// (1.0 = very likely human, 0.0 = very likely bot). We reject anything
// below the threshold (default 0.5, tweakable via RECAPTCHA_MIN_SCORE).
//
// Docs: https://developers.google.com/recaptcha/docs/v3
//
// When RECAPTCHA_SECRET_KEY isn't set we treat captcha as "skipped" so
// local dev / preview envs without keys still work.

import { env, features } from './env'

const VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify'

const DEFAULT_MIN_SCORE = 0.5

export async function verifyRecaptcha(
  token: string | undefined | null,
  expectedAction: string,
  remoteIp?: string,
): Promise<{ ok: boolean; score?: number; error?: string }> {
  if (!features.recaptcha) {
    // Captcha not configured → pass through. Operator opted into raw signup.
    return { ok: true }
  }
  if (!token || token.length < 10) {
    return { ok: false, error: 'No captcha token provided.' }
  }

  const body = new URLSearchParams()
  body.set('secret', env.recaptchaSecretKey)
  body.set('response', token)
  if (remoteIp) body.set('remoteip', remoteIp)

  try {
    const r = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
    const j: any = await r.json().catch(() => ({}))
    if (j?.success !== true) {
      const codes = j?.['error-codes'] ?? ['unknown']
      return { ok: false, error: `Captcha rejected: ${codes.join(', ')}` }
    }
    // Optionally enforce the action matches what the client said it was doing.
    if (expectedAction && j?.action && j.action !== expectedAction) {
      return { ok: false, error: `Captcha action mismatch: ${j.action}` }
    }
    const score = typeof j?.score === 'number' ? j.score : 1
    const minScore = env.recaptchaMinScore ?? DEFAULT_MIN_SCORE
    if (score < minScore) {
      return { ok: false, score, error: `Bot-like behaviour (score ${score.toFixed(2)} < ${minScore}).` }
    }
    return { ok: true, score }
  } catch (e: any) {
    return { ok: false, error: 'Captcha service unreachable.' }
  }
}
