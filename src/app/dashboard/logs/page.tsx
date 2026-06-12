import Link from 'next/link'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'

/** /dashboard/logs — every API call against the user's keys, with full
 *  request/response detail. Linked from the dashboard "all →" link. */
export default async function LogsPage({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const user = await requireUser()

  const q = (searchParams.q ?? '').trim()
  const statusFilter = searchParams.status ?? 'all'
  const windowKey = searchParams.window ?? '24h'
  const windowMs =
    windowKey === '1h'  ? 60 * 60 * 1000 :
    windowKey === '7d'  ? 7 * 24 * 60 * 60 * 1000 :
    windowKey === '30d' ? 30 * 24 * 60 * 60 * 1000 :
                          24 * 60 * 60 * 1000  // default 24h
  const since = new Date(Date.now() - windowMs)

  const where: any = { userId: user.id, createdAt: { gte: since } }
  if (statusFilter === 'success') where.status = { gte: 200, lt: 300 }
  if (statusFilter === 'error')   where.status = { gte: 400 }
  if (q) where.OR = [
    { model: { contains: q } },
    { errorCode: { contains: q } },
  ]

  const logs = await prisma.usageLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { apiKey: { select: { label: true, prefix: true } } },
  })

  const fmt = (n: number) => n.toLocaleString()
  const brandModel = (m: string) => m.replace(/^fm-council(:|-)/, 'achilles$1').replace(/^fm-council$/, 'achilles')

  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">§ logs</div>
        <h1 className="display text-4xl">Request logs</h1>
        <p className="mt-2 text-sm text-ivory/55">
          Every API call against your keys, with full request and response detail.
        </p>
      </div>

      {/* Filter bar */}
      <form className="flex flex-wrap gap-2 items-center">
        <div className="flex-1 min-w-[260px] relative">
          <input
            name="q"
            defaultValue={q}
            placeholder="Search by model or error code…"
            className="input pl-9 text-sm"
          />
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ivory/40">⌕</span>
        </div>
        <select name="status" defaultValue={statusFilter} className="input text-sm w-auto">
          <option value="all">All status</option>
          <option value="success">2xx success</option>
          <option value="error">4xx / 5xx error</option>
        </select>
        <select name="window" defaultValue={windowKey} className="input text-sm w-auto">
          <option value="1h">Last 1 hour</option>
          <option value="24h">Last 24 hours</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
        </select>
        <button type="submit" className="btn btn-secondary text-xs px-3 py-2">Apply</button>
      </form>

      {logs.length === 0 ? (
        <div className="card text-center py-12 text-ivory/40">
          <div className="text-3xl mb-2 opacity-50">∅</div>
          <div className="text-sm">No requests in this window.</div>
        </div>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-ivory/40 border-b border-border/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Time</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Method</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Model</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Key</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Tokens (in / out)</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider text-right">Cost</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider text-right">Latency</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => {
                const ok = l.status >= 200 && l.status < 300
                return (
                  <tr key={l.id} className="border-b border-border/30 hover:bg-panel2/40 transition">
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/70 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-bronze">POST</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/85 truncate max-w-[260px]" title={brandModel(l.model)}>
                      {brandModel(l.model)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-ivory/50">
                      {l.apiKey?.label ?? (l.apiKey?.prefix ? `…${l.apiKey.prefix}` : 'playground')}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/75 whitespace-nowrap">
                      <span className="text-ivory/45">in</span> {fmt(l.inputTokens)} {' / '}
                      <span className="text-ivory/45">out</span> {fmt(l.outputTokens)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-accent text-right whitespace-nowrap">
                      {formatCents(l.costCents)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/60 text-right whitespace-nowrap">
                      {(l.durationMs / 1000).toFixed(1)} s
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono ${
                        ok ? 'bg-success/20 text-success border border-success/30'
                           : 'bg-danger/20 text-danger border border-danger/30'
                      }`}>
                        {l.status}{l.errorCode ? `·${l.errorCode}` : ''}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="text-center text-xs text-ivory/40">
        Showing last {logs.length} of recent requests. <Link href="/dashboard/keys" className="text-bronze hover:text-gold">Manage keys →</Link>
      </div>
    </div>
  )
}
