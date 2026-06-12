'use client'

import { useState } from 'react'

type Entry = {
  id: string
  provider: string
  model: string
  codename: string
  ok: boolean
  latencyMs: number
  error?: string
  preview?: string
}

type Report = {
  checkedAt: string
  total: number
  healthy: number
  results: Entry[]
}

export default function HealthClient() {
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function run() {
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/admin/health', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setReport(j)
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  // Group results by provider for readability.
  const grouped: Record<string, Entry[]> = {}
  if (report) {
    for (const r of report.results) {
      (grouped[r.provider] ??= []).push(r)
    }
  }

  return (
    <>
      <div className="card">
        <div className="flex items-center gap-3">
          <button onClick={run} disabled={busy} className="btn btn-primary">
            {busy ? 'Summoning…' : report ? '↻ Re-summon all' : '▸ Summon every champion'}
          </button>
          {report && (
            <div className="text-sm font-mono">
              <span className={report.healthy === report.total ? 'text-success' : report.healthy > 0 ? 'text-bronze' : 'text-danger'}>
                {report.healthy} / {report.total} alive
              </span>
              <span className="text-ivory/30 ml-3">
                {new Date(report.checkedAt).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>
        {err && <p className="mt-3 text-sm text-danger">{err}</p>}
        {!report && !busy && (
          <p className="mt-3 text-xs text-ivory/50">
            Takes ~10 seconds. Pings every (provider, model) used by any of the 12 workflows with a tiny call.
          </p>
        )}
      </div>

      {report && Object.entries(grouped).map(([provider, entries]) => (
        <div key={provider} className="card">
          <div className="flex items-center justify-between mb-3">
            <div className="eyebrow">{provider}</div>
            <div className="text-xs font-mono text-ivory/40">
              {entries.filter((e) => e.ok).length} / {entries.length} alive
            </div>
          </div>
          <div className="space-y-1.5">
            {entries.map((e) => (
              <div key={e.id} className={`flex items-center gap-3 py-2 px-3 rounded-md border ${
                e.ok ? 'border-success/20 bg-success/5' : 'border-danger/20 bg-danger/5'
              }`}>
                <div className={`text-lg ${e.ok ? 'text-success' : 'text-danger'}`}>
                  {e.ok ? '✓' : '✕'}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="font-display text-base text-gold">{e.codename}</span>
                    <span className="font-mono text-[10px] text-ivory/40">·</span>
                    <span className="font-mono text-xs text-ivory/55 truncate">{e.model}</span>
                  </div>
                  {e.ok ? (
                    <div className="font-mono text-[10px] text-ivory/40 truncate">
                      reply: &ldquo;{e.preview}&rdquo;
                    </div>
                  ) : (
                    <div className="font-mono text-[10px] text-danger/80 break-all" title={e.error}>
                      {e.error}
                    </div>
                  )}
                </div>
                <div className="font-mono text-xs text-ivory/50">{e.latencyMs}ms</div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
