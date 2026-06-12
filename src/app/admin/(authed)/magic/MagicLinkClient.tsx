'use client'

import { useState } from 'react'

export default function MagicLinkClient({ baseUrl }: { baseUrl: string }) {
  const [email, setEmail] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  async function issue(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null); setLink(null); setCopied(false)
    try {
      const r = await fetch('/api/admin/magic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setLink(`${baseUrl}/login?magic=${j.token}`)
      setExpiresAt(j.expiresAt)
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  function copy() {
    if (!link) return
    navigator.clipboard.writeText(link)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <>
      <form onSubmit={issue} className="card">
        <label className="eyebrow block mb-2">tester email</label>
        <div className="flex gap-2">
          <input
            type="email" required value={email} autoFocus
            onChange={(e) => setEmail(e.target.value)}
            placeholder="someone@example.com"
            className="input flex-1" />
          <button disabled={busy} className="btn btn-primary px-5">
            {busy ? 'Forging…' : 'Forge link'}
          </button>
        </div>
        {err && <p className="mt-3 text-sm text-danger">{err}</p>}
      </form>

      {link && (
        <div className="card card-glow">
          <div className="eyebrow mb-3">link forged — copy now</div>
          <code className="block font-mono text-xs break-all p-3 bg-bg/60 rounded border border-bronze/30">{link}</code>
          <div className="mt-3 flex items-center gap-3">
            <button onClick={copy} className="btn btn-secondary text-sm">
              {copied ? '✓ copied' : 'Copy link'}
            </button>
            {expiresAt && (
              <span className="text-xs font-mono text-ivory/40">
                expires {new Date(expiresAt).toLocaleTimeString()} ({Math.max(0, Math.round((expiresAt - Date.now()) / 60000))}m)
              </span>
            )}
          </div>
          <p className="mt-3 text-xs text-ivory/50">
            Share this URL with the tester. When they open it, they&apos;ll be logged in as
            <code className="kbd mx-1">{email}</code> and dropped on the dashboard.
            The link is single-use and expires in 15 minutes.
          </p>
        </div>
      )}
    </>
  )
}
