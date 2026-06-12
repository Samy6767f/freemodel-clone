'use client'

import { useEffect, useState } from 'react'

type Report = {
  id: number
  kind: string
  createdAt: string
  summary: string
  patterns: string[]
  recommendations: string[]
  criticalAlerts: string[]
  unresolved: string[]
  windowStart: string
  windowEnd: string
  eventCount: number
}

type HealthRow = {
  provider: string
  model: string
  calls: number
  ok: number
  okRate: number
  p50LatencyMs: number
  p95LatencyMs: number
  lastErrorMsg?: string
  lastErrorClass?: string
  lastErrorAt?: string
}

export default function ObserverClient() {
  const [reports, setReports] = useState<Report[]>([])
  const [health, setHealth] = useState<HealthRow[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function load() {
    try {
      const r = await fetch('/api/admin/observer/data', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setReports(j.reports ?? [])
      setHealth(j.health ?? [])
    } catch (e: any) { setErr(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  async function runNow() {
    setRunning(true); setErr(null)
    try {
      const r = await fetch('/api/admin/observer/run', { method: 'POST' })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      await load()
    } catch (e: any) { setErr(e.message) } finally { setRunning(false) }
  }

  const latest = reports[0]
  const sickModels = health.filter((h) => h.calls >= 5 && h.okRate < 0.5)

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={runNow} disabled={running} className="btn btn-primary">
          {running ? 'Observer thinking…' : '↻ Run observer now'}
        </button>
        {latest && (
          <span className="text-xs font-mono text-ivory/40">
            latest report: {new Date(latest.createdAt).toLocaleString()}
          </span>
        )}
        {err && <span className="text-sm text-danger">{err}</span>}
      </div>

      {!loading && !latest && (
        <div className="card text-center py-10 text-ivory/50">
          <div className="text-3xl mb-2 opacity-50">⌛</div>
          <div>No reports yet. Click <em>Run observer now</em> to generate the first one.</div>
        </div>
      )}

      {latest && <LatestReport r={latest} />}

      {sickModels.length > 0 && <SickModelsCard rows={sickModels} />}

      <FullHealthTable rows={health} />

      {reports.length > 1 && <ReportHistory reports={reports.slice(1)} />}
    </div>
  )
}

function LatestReport({ r }: { r: Report }) {
  return (
    <div className="card card-glow space-y-4">
      <div>
        <div className="eyebrow">latest summary</div>
        <p className="text-ivory/85 mt-2 leading-relaxed">{r.summary}</p>
      </div>
      {r.criticalAlerts.length > 0 && (
        <Block title="critical · attention required" tone="danger" items={r.criticalAlerts} />
      )}
      {r.patterns.length > 0 && (
        <Block title="patterns" tone="bronze" items={r.patterns} />
      )}
      {r.recommendations.length > 0 && (
        <Block title="recommendations" tone="gold" items={r.recommendations} />
      )}
      {r.unresolved.length > 0 && (
        <Block title="for human review" tone="ivory" items={r.unresolved} />
      )}
      <div className="text-[11px] font-mono text-ivory/35 pt-3 border-t border-border/60">
        {r.eventCount} events · window {new Date(r.windowStart).toLocaleTimeString()} → {new Date(r.windowEnd).toLocaleTimeString()}
      </div>
    </div>
  )
}

function Block({ title, tone, items }: { title: string; tone: 'danger'|'bronze'|'gold'|'ivory'; items: string[] }) {
  const toneClass = {
    danger: 'text-danger border-danger/40 bg-danger/5',
    bronze: 'text-bronze border-bronze/40 bg-bronze/5',
    gold:   'text-gold border-gold/40 bg-gold/5',
    ivory:  'text-ivory/70 border-border bg-ivory/5',
  }[tone]
  return (
    <div className={`p-3 rounded-md border ${toneClass}`}>
      <div className="text-[10px] font-mono uppercase tracking-widest mb-2">{title}</div>
      <ul className="space-y-1 text-sm">
        {items.map((it, i) => (<li key={i} className="text-ivory/85">· {it}</li>))}
      </ul>
    </div>
  )
}

function SickModelsCard({ rows }: { rows: HealthRow[] }) {
  return (
    <div className="card border-danger/30">
      <div className="eyebrow mb-3">struggling models · last 6h</div>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div key={`${r.provider}/${r.model}`} className="flex items-center gap-3 py-1.5 px-2 rounded hover:bg-panel2/40">
            <span className="text-danger font-mono text-sm w-12">{Math.round(r.okRate * 100)}%</span>
            <div className="flex-1 min-w-0">
              <div className="font-mono text-xs text-ivory truncate">{r.provider}/{r.model}</div>
              {r.lastErrorMsg && (
                <div className="font-mono text-[10px] text-danger/70 truncate">{r.lastErrorMsg}</div>
              )}
            </div>
            <span className="text-[10px] font-mono text-ivory/40">{r.ok}/{r.calls} ok</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function FullHealthTable({ rows }: { rows: HealthRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className="card">
      <div className="eyebrow mb-3">model health · last 6h · {rows.length} models seen</div>
      <table className="w-full text-sm">
        <thead className="text-[10px] font-mono uppercase tracking-widest text-ivory/40 border-b border-border/60">
          <tr>
            <th className="text-left py-2 font-normal">model</th>
            <th className="text-right font-normal">calls</th>
            <th className="text-right font-normal">ok%</th>
            <th className="text-right font-normal">p50</th>
            <th className="text-right font-normal">p95</th>
            <th className="text-left font-normal pl-3">last error</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.provider}/${r.model}`} className="border-b border-border/30 hover:bg-panel2/40">
              <td className="py-2">
                <div className="font-mono text-xs text-ivory/85 truncate max-w-[280px]">{r.model}</div>
                <div className="font-mono text-[10px] text-ivory/40">{r.provider}</div>
              </td>
              <td className="text-right font-mono text-ivory/70">{r.calls}</td>
              <td className={`text-right font-mono ${
                r.okRate >= 0.9 ? 'text-success' : r.okRate >= 0.5 ? 'text-bronze' : 'text-danger'
              }`}>
                {Math.round(r.okRate * 100)}%
              </td>
              <td className="text-right font-mono text-ivory/55 text-xs">{r.p50LatencyMs}ms</td>
              <td className="text-right font-mono text-ivory/55 text-xs">{r.p95LatencyMs}ms</td>
              <td className="pl-3 font-mono text-[10px] text-danger/70 max-w-[260px] truncate" title={r.lastErrorMsg ?? ''}>
                {r.lastErrorMsg ?? ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ReportHistory({ reports }: { reports: Report[] }) {
  return (
    <div className="card">
      <div className="eyebrow mb-3">earlier reports</div>
      <div className="space-y-2">
        {reports.map((r) => (
          <details key={r.id} className="border border-border/60 rounded-md">
            <summary className="cursor-pointer py-2 px-3 flex items-center justify-between">
              <span className="text-xs font-mono text-ivory/50">{new Date(r.createdAt).toLocaleString()}</span>
              <span className="text-xs text-ivory/85 truncate flex-1 px-3">{r.summary.slice(0, 80)}…</span>
              <span className="text-[10px] font-mono text-ivory/40">{r.eventCount} events</span>
            </summary>
            <div className="px-3 pb-3 text-sm text-ivory/75 whitespace-pre-wrap">{r.summary}</div>
          </details>
        ))}
      </div>
    </div>
  )
}
