'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'

type Mode = 'signin' | 'signup' | 'forgot' | 'reset'

declare global {
  interface Window {
    grecaptcha?: {
      ready: (cb: () => void) => void
      execute: (siteKey: string, opts: { action: string }) => Promise<string>
    }
  }
}

export default function LoginClient(props: {
  recaptchaSiteKey: string | null
  recaptchaEnabled: boolean
}) {
  return (
    <Suspense fallback={<main className="min-h-screen flex items-center justify-center"><div className="text-zinc-500 text-sm">Loading…</div></main>}>
      <Form {...props} />
    </Suspense>
  )
}

function Form({ recaptchaSiteKey, recaptchaEnabled }: { recaptchaSiteKey: string | null; recaptchaEnabled: boolean }) {
  const router = useRouter()
  const params = useSearchParams()
  const magicToken = params.get('magic')
  const initialMode: Mode = params.get('ref') ? 'signup' : 'signin'
  const [mode, setMode] = useState<Mode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [referralCode, setReferralCode] = useState(params.get('ref') ?? '')
  const [resetCode, setResetCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [magicStatus, setMagicStatus] = useState<'idle' | 'verifying' | 'success' | 'failed'>(magicToken ? 'verifying' : 'idle')
  const recaptchaLoaded = useRef(false)

  // ── Magic link flow ────────────────────────────────────────
  useEffect(() => {
    if (!magicToken) return
    let cancelled = false
    ;(async () => {
      try {
        const r = await fetch('/api/auth/magic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: magicToken }),
        })
        const j = await r.json()
        if (cancelled) return
        if (!r.ok) { setMagicStatus('failed'); setErr(j?.error?.message ?? 'Magic link failed.'); return }
        setMagicStatus('success')
        router.replace('/dashboard')
      } catch (e: any) {
        if (cancelled) return
        setMagicStatus('failed')
        setErr(e?.message ?? 'Magic link failed.')
      }
    })()
    return () => { cancelled = true }
  }, [magicToken, router])

  // ── reCAPTCHA v3 script loader ─────────────────────────────
  // v3 is invisible — no widget renders. We load the script once and call
  // grecaptcha.execute() at submit time.
  useEffect(() => {
    if (!recaptchaEnabled || !recaptchaSiteKey || recaptchaLoaded.current) return
    if (mode !== 'signup') return
    const SCRIPT_ID = 'google-recaptcha-v3-script'
    if (document.getElementById(SCRIPT_ID)) {
      recaptchaLoaded.current = true
      return
    }
    const s = document.createElement('script')
    s.id = SCRIPT_ID
    s.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(recaptchaSiteKey)}`
    s.async = true; s.defer = true
    document.head.appendChild(s)
    recaptchaLoaded.current = true
  }, [mode, recaptchaEnabled, recaptchaSiteKey])

  /** Returns a fresh v3 token. Throws if the API isn't loaded yet. */
  async function getRecaptchaToken(action: string): Promise<string> {
    if (!recaptchaEnabled || !recaptchaSiteKey) return ''
    if (!window.grecaptcha) throw new Error('Captcha is still loading — try again in a second.')
    return new Promise((resolve, reject) => {
      window.grecaptcha!.ready(() => {
        window.grecaptcha!.execute(recaptchaSiteKey, { action })
          .then(resolve)
          .catch(reject)
      })
    })
  }

  // ── Submit handlers ────────────────────────────────────────
  async function doSignup(e: React.FormEvent) {
    e.preventDefault()
    setErr(null); setInfo(null); setBusy(true)
    try {
      let captchaToken: string | undefined
      if (recaptchaEnabled) {
        captchaToken = await getRecaptchaToken('signup')
      }
      const r = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email, password,
          captchaToken,
          referralCode: referralCode || undefined,
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Sign up failed.')
      router.push('/dashboard')
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function doSignin(e: React.FormEvent) {
    e.preventDefault()
    setErr(null); setInfo(null); setBusy(true)
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Sign in failed.')
      router.push('/dashboard')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  async function doForgot(e: React.FormEvent) {
    e.preventDefault()
    setErr(null); setInfo(null); setBusy(true)
    try {
      const r = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j?.error?.message ?? 'Failed')
      }
      setInfo('If your Telegram is verified, the reset code is on its way to your chat with @AchillesAi000_bot. Otherwise check with the admin.')
      setMode('reset')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  async function doReset(e: React.FormEvent) {
    e.preventDefault()
    setErr(null); setInfo(null); setBusy(true)
    try {
      const r = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: resetCode, newPassword }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Reset failed.')
      router.push('/dashboard')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  // ── Magic verifying screen ────────────────────────────────
  if (magicToken && magicStatus !== 'failed') {
    return (
      <main className="min-h-screen flex items-center justify-center px-4 relative">
        <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
        <div className="relative w-full max-w-md card card-glow text-center py-10">
          <div className="w-14 h-14 mx-auto rounded-xl bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-3xl font-bold shadow-glow">Α</div>
          <h1 className="display text-3xl mt-5">Opening the gates…</h1>
          <p className="mt-2 text-sm text-ivory/55">Verifying your magic link.</p>
          <div className="mt-6 inline-flex items-center gap-2 text-sm text-bronze">
            <span className="live-dot" /> {magicStatus === 'success' ? 'Signed in. Redirecting…' : 'Verifying token…'}
          </div>
        </div>
      </main>
    )
  }

  const isSignup = mode === 'signup'
  const titles = {
    signin: { eyebrow: 'sign in',         h: 'Return to the arena.',    sub: 'Welcome back.' },
    signup: { eyebrow: 'sign up',         h: 'Forge your name.',         sub: 'New account · $1 trial credit on first sign in.' },
    forgot: { eyebrow: 'forgot password', h: 'Reset your password.',     sub: 'Enter your email — we\'ll send a code.' },
    reset:  { eyebrow: 'reset password',  h: 'Set a new password.',      sub: 'Paste the 6-digit code we just sent to your Telegram.' },
  }[mode]

  return (
    <main className="min-h-screen flex items-start sm:items-center justify-center px-4 py-8 sm:py-12 relative">
      {/* grid-bg uses mask-image which would clip the form if applied to the
       *  parent of the card. Render it as a separate background layer instead. */}
      <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
      <div className="relative w-full max-w-md card card-glow p-8 sm:p-10">
        <div>
          <Link href="/" className="text-xs text-ivory/40 hover:text-gold font-mono">← home</Link>
          <div className="mt-4 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-xl font-bold shadow-glow">Α</div>
            <div>
              <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
              <div className="text-[10px] text-ivory/40 font-mono tracking-[0.15em] leading-none mt-0.5">COUNCIL · AI</div>
            </div>
          </div>

          {(mode === 'signin' || mode === 'signup') && (
            <div className="mt-6 flex gap-1 p-1 rounded-lg bg-bg/40 border border-border/60">
              <ModeTab active={mode === 'signin'} onClick={() => { setMode('signin'); setErr(null); setInfo(null) }}>Sign in</ModeTab>
              <ModeTab active={mode === 'signup'} onClick={() => { setMode('signup'); setErr(null); setInfo(null) }}>Sign up</ModeTab>
            </div>
          )}

          <div className="mt-6">
            <div className="eyebrow">{titles.eyebrow}</div>
            <h1 className="display text-3xl mt-1">{titles.h}</h1>
            <p className="mt-2 text-ivory/55 text-sm">{titles.sub}</p>
          </div>

          {info && <p className="mt-4 text-sm text-success">{info}</p>}
          {err  && <p className="mt-4 text-sm text-danger">{err}</p>}

          {mode === 'signin' && (
            <form onSubmit={doSignin} className="mt-8 space-y-6">
              <Field label="email">
                <input type="email" required value={email} autoFocus
                  onChange={(e) => setEmail(e.target.value)} className="input" placeholder="you@example.com" />
              </Field>
              <Field label="password">
                <input type="password" required value={password}
                  onChange={(e) => setPassword(e.target.value)} className="input" placeholder="••••••••" />
              </Field>
              <button disabled={busy} className="btn btn-primary w-full py-3 text-base mt-2">{busy ? 'Signing in…' : 'Sign in'}</button>
              <div className="flex items-center justify-between text-xs">
                <button type="button" onClick={() => { setMode('forgot'); setErr(null) }} className="text-gold hover:text-ivory">Forgot password?</button>
                <button type="button" onClick={() => { setMode('signup'); setErr(null) }} className="text-ivory/55 hover:text-ivory">Sign up instead</button>
              </div>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={doSignup} className="mt-8 space-y-6">
              <Field label="email">
                <input type="email" required value={email} autoFocus
                  onChange={(e) => setEmail(e.target.value)} className="input" placeholder="you@example.com" />
              </Field>
              <Field label="password · 8+ chars">
                <input type="password" required minLength={8} value={password}
                  onChange={(e) => setPassword(e.target.value)} className="input" placeholder="••••••••" />
              </Field>
              <Field label="referral code · optional">
                <input type="text" value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value)} className="input" placeholder="both you and your friend get $10" />
              </Field>
              <button disabled={busy} className="btn btn-primary w-full py-3 text-base mt-2">{busy ? 'Forging…' : 'Forge account'}</button>
              {recaptchaEnabled ? (
                <p className="text-[10px] text-ivory/30 leading-relaxed text-center">
                  Protected by reCAPTCHA — Google&apos;s{' '}
                  <a className="underline hover:text-ivory/60" href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and{' '}
                  <a className="underline hover:text-ivory/60" href="https://policies.google.com/terms" target="_blank" rel="noreferrer">Terms</a> apply.
                </p>
              ) : (
                <p className="text-[11px] font-mono text-ivory/40 text-center">
                  captcha disabled · operator hasn&apos;t set RECAPTCHA_*
                </p>
              )}
              <p className="text-xs text-center text-ivory/40">
                Already have an account?{' '}
                <button type="button" onClick={() => { setMode('signin'); setErr(null) }} className="text-gold hover:text-ivory">Sign in</button>
              </p>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={doForgot} className="mt-8 space-y-6">
              <Field label="email">
                <input type="email" required value={email} autoFocus
                  onChange={(e) => setEmail(e.target.value)} className="input" placeholder="you@example.com" />
              </Field>
              <button disabled={busy} className="btn btn-primary w-full py-3 text-base mt-2">{busy ? 'Sending…' : 'Send reset code'}</button>
              <button type="button" onClick={() => { setMode('signin'); setErr(null) }} className="btn btn-ghost w-full">← Back to sign in</button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={doReset} className="mt-8 space-y-6">
              <Field label="email">
                <input type="email" required value={email}
                  onChange={(e) => setEmail(e.target.value)} className="input" />
              </Field>
              <Field label="6-digit code · check Telegram">
                <input type="text" inputMode="numeric" pattern="\d{6}" maxLength={6} required
                  value={resetCode} onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ''))}
                  className="input font-mono text-2xl tracking-[0.4em] text-center" placeholder="••••••" />
                <p className="mt-1.5 text-[10px] font-mono text-ivory/40 text-center">
                  the bot @AchillesAi000_bot just messaged you
                </p>
              </Field>
              <Field label="new password · 8+ chars · must differ from current">
                <input type="password" required minLength={8} value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)} className="input" placeholder="••••••••" />
              </Field>
              <button disabled={busy} className="btn btn-primary w-full py-3 text-base mt-2">{busy ? 'Resetting…' : 'Set new password'}</button>
              <button type="button" onClick={() => { setMode('signin'); setErr(null) }} className="btn btn-ghost w-full">← Back to sign in</button>
            </form>
          )}
        </div>
      </div>
    </main>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block mb-1.5 text-[11px] font-mono uppercase tracking-[0.18em] text-gold/90">
        {label}
      </label>
      {children}
    </div>
  )
}

function ModeTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex-1 py-2 rounded-md text-sm font-medium transition ${
        active
          ? 'bg-gradient-to-b from-bronze/25 to-bronze/5 text-gold border border-bronze/40 shadow-glow'
          : 'text-ivory/50 hover:text-ivory'
      }`}>
      {children}
    </button>
  )
}
