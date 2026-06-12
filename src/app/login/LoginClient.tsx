'use client'

import { useState } from 'react'
import Link from 'next/link'

const COUNCIL_NAMES = ['Achilles', 'Oracle', 'Pythia', 'Vulcan', 'Zeus', 'Themis', 'Hermes']
const COUNCIL_GLYPHS = ['⚔', '◉', '✶', '⚒', '☈', '⚖', '☿']

type Tab = 'email' | 'magic'

export default function LoginClient() {
  const [tab, setTab] = useState<Tab>('email')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [magicEmail, setMagicEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [showSignup, setShowSignup] = useState(false)
  const [signupName, setSignupName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupPassword, setSignupPassword] = useState('')

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    if (!email || !password) return
    setLoading(true); setError(null)
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error ?? 'Login failed')
      window.location.href = '/dashboard'
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleMagic(e: React.FormEvent) {
    e.preventDefault()
    if (!magicEmail) return
    setLoading(true); setError(null); setSuccess(null)
    try {
      const r = await fetch('/api/auth/magic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: magicEmail }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error ?? 'Failed to send link')
      setSuccess('Check your inbox — magic link sent.')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault()
    if (!signupEmail || !signupPassword) return
    setLoading(true); setError(null)
    try {
      const r = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: signupName, email: signupEmail, password: signupPassword }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error ?? 'Signup failed')
      window.location.href = '/dashboard'
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex" style={{ background: '#07060a' }}>

      {/* ── Left panel — decorative ─────────────────────────── */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden flex-col items-center justify-center p-12">

        {/* Background layers */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 70% at 50% 30%, rgba(255,107,53,0.12), transparent 65%),' +
              'radial-gradient(ellipse 60% 60% at 80% 80%, rgba(200,118,61,0.08), transparent 55%)',
          }}
        />
        <div className="absolute inset-0 grid-bg opacity-30 pointer-events-none" />

        {/* Thin vertical line */}
        <div
          className="absolute right-0 top-0 bottom-0 w-px"
          style={{ background: 'linear-gradient(180deg, transparent 0%, rgba(200,118,61,0.3) 30%, rgba(200,118,61,0.3) 70%, transparent 100%)' }}
        />

        {/* Floating glyphs */}
        {COUNCIL_GLYPHS.map((g, i) => (
          <div
            key={g}
            className="absolute font-display animate-float"
            style={{
              fontSize: `${2 + (i % 3) * 0.5}rem`,
              left: `${8 + (i * 14) % 80}%`,
              top: `${12 + (i * 17) % 72}%`,
              opacity: 0.045 + (i % 3) * 0.01,
              animationDuration: `${7 + i * 1.3}s`,
              animationDelay: `${i * 0.8}s`,
            }}
          >
            {g}
          </div>
        ))}

        {/* Content */}
        <div className="relative z-10 max-w-sm text-center">
          {/* Brand mark */}
          <div className="flex items-center justify-center gap-3 mb-10">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center font-display text-2xl font-bold shadow-glow"
              style={{
                background: 'linear-gradient(135deg, #ff8c55 0%, #c8763d 50%, #f0c87d 100%)',
                color: '#07060a',
              }}
            >
              Α
            </div>
            <div className="text-left">
              <div className="font-display text-2xl text-ivory tracking-tight">Achilles</div>
              <div className="text-[11px] font-mono text-ivory/35 uppercase tracking-[0.2em]">Council · AI</div>
            </div>
          </div>

          <h2 className="display text-4xl text-ivory/90 mb-4 leading-tight">
            Many minds.<br />
            <span
              className="text-gradient"
              style={{ backgroundImage: 'linear-gradient(135deg, #ff8c55 0%, #f0c87d 100%)' }}
            >
              One answer.
            </span>
          </h2>
          <p className="text-sm text-ivory/45 leading-relaxed">
            A council of AI champions debates every question and delivers a single, judged answer.
          </p>

          {/* Council member list */}
          <div className="mt-10 flex flex-wrap gap-2 justify-center">
            {COUNCIL_NAMES.map((n, i) => (
              <span
                key={n}
                className="chip"
                style={{ animationDelay: `${i * 0.12}s` }}
              >
                {COUNCIL_GLYPHS[i]} {n}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ── Right panel — form ──────────────────────────────── */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12 relative">
        {/* Mobile brand */}
        <Link href="/" className="lg:hidden flex items-center gap-2 mb-8">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center font-display text-lg font-bold"
            style={{ background: 'linear-gradient(135deg, #ff8c55, #c8763d)', color: '#07060a' }}
          >
            Α
          </div>
          <span className="font-display text-xl text-ivory">Achilles</span>
        </Link>

        <div className="w-full max-w-[360px]">
          {!showSignup ? (
            <>
              <h1 className="display text-3xl text-ivory mb-1">Welcome back</h1>
              <p className="text-sm text-ivory/40 mb-7">
                No account?{' '}
                <button
                  onClick={() => { setShowSignup(true); setError(null) }}
                  className="text-gold hover:text-ivory transition underline underline-offset-2"
                >
                  Create one free
                </button>
              </p>

              {/* Tab switcher */}
              <div className="flex rounded-xl border border-border/60 bg-panel/50 p-1 mb-6 gap-1">
                {(['email', 'magic'] as Tab[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => { setTab(t); setError(null); setSuccess(null) }}
                    className={[
                      'flex-1 py-2 rounded-lg text-xs font-mono uppercase tracking-widest transition-all duration-200',
                      tab === t
                        ? 'bg-gradient-to-b from-bronze/20 to-bronze/8 border border-bronze/35 text-gold shadow-sm'
                        : 'text-ivory/40 hover:text-ivory/70',
                    ].join(' ')}
                  >
                    {t === 'email' ? '⌨ Password' : '✦ Magic link'}
                  </button>
                ))}
              </div>

              {/* Email/password login */}
              {tab === 'email' && (
                <form onSubmit={handleLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-mono text-ivory/40 uppercase tracking-wider mb-1.5">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      className="input"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-mono text-ivory/40 uppercase tracking-wider">Password</label>
                      <Link href="/forgot-password" className="text-[11px] text-ivory/35 hover:text-gold transition">
                        Forgot?
                      </Link>
                    </div>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="input"
                    />
                  </div>
                  {error && (
                    <div className="rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-sm text-danger/90">
                      {error}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn btn-primary w-full mt-2 h-11"
                  >
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <span className="live-dot" /> Signing in…
                      </span>
                    ) : 'Sign in →'}
                  </button>
                </form>
              )}

              {/* Magic link */}
              {tab === 'magic' && (
                <form onSubmit={handleMagic} className="space-y-3">
                  <div>
                    <label className="block text-xs font-mono text-ivory/40 uppercase tracking-wider mb-1.5">Email</label>
                    <input
                      type="email"
                      value={magicEmail}
                      onChange={(e) => setMagicEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      className="input"
                    />
                  </div>
                  {error && (
                    <div className="rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-sm text-danger/90">
                      {error}
                    </div>
                  )}
                  {success && (
                    <div className="rounded-lg border border-success/30 bg-success/8 px-3 py-2 text-sm text-success/90">
                      ✓ {success}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={loading || !!success}
                    className="btn btn-primary w-full mt-2 h-11"
                  >
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <span className="live-dot" /> Sending…
                      </span>
                    ) : success ? '✓ Link sent' : 'Send magic link →'}
                  </button>
                </form>
              )}
            </>
          ) : (
            /* ── Sign-up form ── */
            <>
              <h1 className="display text-3xl text-ivory mb-1">Create account</h1>
              <p className="text-sm text-ivory/40 mb-7">
                Already have one?{' '}
                <button
                  onClick={() => { setShowSignup(false); setError(null) }}
                  className="text-gold hover:text-ivory transition underline underline-offset-2"
                >
                  Sign in
                </button>
              </p>
              <form onSubmit={handleSignup} className="space-y-3">
                <div>
                  <label className="block text-xs font-mono text-ivory/40 uppercase tracking-wider mb-1.5">Name (optional)</label>
                  <input
                    type="text"
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="Your name"
                    className="input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-ivory/40 uppercase tracking-wider mb-1.5">Email</label>
                  <input
                    type="email"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                    className="input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-ivory/40 uppercase tracking-wider mb-1.5">Password</label>
                  <input
                    type="password"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    placeholder="8+ characters"
                    required
                    minLength={8}
                    className="input"
                  />
                </div>
                {error && (
                  <div className="rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-sm text-danger/90">
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="btn btn-primary w-full mt-2 h-11"
                >
                  {loading ? (
                    <span className="flex items-center gap-2">
                      <span className="live-dot" /> Creating…
                    </span>
                  ) : 'Create account →'}
                </button>
                <p className="text-center text-[11px] text-ivory/30 mt-3">
                  By signing up you agree to our{' '}
                  <Link href="/terms" className="text-ivory/50 hover:text-gold transition">Terms</Link>
                </p>
              </form>
            </>
          )}

          {/* Footer */}
          <div className="mt-8 pt-6 border-t border-border/40 flex items-center justify-center gap-3">
            <Link href="/" className="text-[11px] text-ivory/30 hover:text-ivory/60 transition font-mono">
              ← Back home
            </Link>
            <span className="text-ivory/15">·</span>
            <Link href="/plans" className="text-[11px] text-ivory/30 hover:text-gold transition font-mono">
              View plans
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
