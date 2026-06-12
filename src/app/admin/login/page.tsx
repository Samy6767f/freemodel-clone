'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'

export default function AdminLoginPage() {
  const router = useRouter()
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  // Scary modal shown when a non-admin email tries to sign in.
  const [showUnauthModal, setShowUnauthModal] = useState(false)

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null); setInfo(null)
    try {
      const r = await fetch('/api/admin/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      // Non-admin email → operator wanted a hard, scary "Unauthorised access"
      // popup instead of pretending we sent a code. We DO NOT advance to the
      // code step in this case — the form stays on email + the modal blocks.
      if (j?.unauthorized) {
        setShowUnauthModal(true)
        return
      }
      setInfo('Code sent. Check your inbox.')
      setStep('code')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/admin/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Invalid code')
      router.push('/admin')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md card border-accent/40">
        <Link href="/" className="text-sm text-zinc-500 hover:text-white">← Home</Link>
        <div className="mt-3 flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-accent" />
          <span className="text-sm font-mono text-accent">ADMIN</span>
        </div>
        <h1 className="mt-1 text-2xl font-semibold">Admin sign in</h1>
        <p className="mt-1 text-zinc-400 text-sm">
          One-time code, every login. Only the configured admin email is allowed in.
        </p>

        {info && <p className="mt-4 text-sm text-success">{info}</p>}
        {err  && <p className="mt-4 text-sm text-danger">{err}</p>}

        {step === 'email' ? (
          <form onSubmit={requestOtp} className="mt-6 space-y-4">
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Admin email</label>
              <input
                type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                className="input" autoFocus placeholder="admin@example.com" />
            </div>
            <button disabled={busy} className="btn btn-primary w-full">
              {busy ? 'Sending…' : 'Send admin code'}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyOtp} className="mt-6 space-y-4">
            <input
              inputMode="numeric" pattern="\d{6}" maxLength={6} required
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className="input font-mono text-2xl tracking-widest text-center" autoFocus placeholder="••••••" />
            <button disabled={busy} className="btn btn-primary w-full">
              {busy ? 'Verifying…' : 'Verify & enter admin'}
            </button>
            <button type="button" onClick={() => setStep('email')} className="btn btn-ghost w-full">
              Use a different email
            </button>
          </form>
        )}
      </div>

      {/* ── Unauthorised access modal — fires when the entered email is not
            the configured admin email. Intentionally scary: red border,
            warning glyph, fingerprint + log notice. */}
      {showUnauthModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowUnauthModal(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border-2 border-danger bg-[#1a0a0e] shadow-[0_0_40px_rgba(255,60,80,0.45)] p-6"
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 rounded-full border-2 border-danger flex items-center justify-center text-2xl text-danger animate-pulse">
                ⚠
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-danger/80">security alert</div>
                <h2 className="text-xl font-semibold text-danger">Unauthorised access</h2>
              </div>
            </div>
            <p className="text-sm text-ivory/85 leading-relaxed">
              This email is <span className="text-danger font-medium">not authorised</span> to access the
              admin console.
            </p>
            <p className="mt-2 text-xs text-ivory/60 leading-relaxed font-mono">
              Your IP address, user agent, and this attempt have been logged.
              Repeated attempts may be reported to the platform&apos;s abuse team
              and your network provider.
            </p>
            <div className="mt-4 px-3 py-2 rounded-md bg-danger/10 border border-danger/40 text-[11px] font-mono text-danger">
              attempt_id: {Math.random().toString(36).slice(2, 10).toUpperCase()} · timestamp {new Date().toISOString()}
            </div>
            <button
              type="button"
              onClick={() => { setShowUnauthModal(false); setEmail('') }}
              className="mt-5 w-full px-4 py-2 rounded-md border border-danger/60 bg-danger/15 text-danger font-mono uppercase tracking-wider text-xs hover:bg-danger/25 transition"
            >
              Acknowledge & leave
            </button>
          </div>
        </div>
      )}
    </main>
  )
}
