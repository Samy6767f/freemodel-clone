'use client'

import { useState } from 'react'

export default function ContactClient() {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null); setInfo(null)
    try {
      const r = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setInfo('Sent — admin will follow up.')
      setBody('')
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <textarea
        rows={6} required minLength={5} maxLength={4000}
        className="input resize-none"
        placeholder="Describe your issue, question, or feedback…"
        value={body} onChange={(e) => setBody(e.target.value)} />
      <button disabled={busy || body.trim().length < 5} className="btn btn-primary">
        {busy ? 'Sending…' : 'Send'}
      </button>
      {info && <p className="text-sm text-success">{info}</p>}
      {err  && <p className="text-sm text-danger">{err}</p>}
    </form>
  )
}
