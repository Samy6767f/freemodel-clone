import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'

export default async function UsagePage() {
  const user = await requireUser()
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const [logs, totals30d] = await Promise.all([
    prisma.usageLog.findMany({
      where: { userId: user.id, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
    prisma.usageLog.aggregate({
      where: { userId: user.id, createdAt: { gte: since } },
      _sum: { inputTokens: true, outputTokens: true, costCents: true },
      _count: true,
    }),
  ])

  const totals = {
    count: totals30d._count,
    input: totals30d._sum.inputTokens ?? 0,
    output: totals30d._sum.outputTokens ?? 0,
    cost: totals30d._sum.costCents ?? 0,
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Usage</h1>

      <div className="grid md:grid-cols-3 gap-4">
        <Stat label="Requests (last 30 days)" value={totals.count.toLocaleString()} />
        <Stat label="Tokens in / out" value={`${totals.input.toLocaleString()} / ${totals.output.toLocaleString()}`} />
        <Stat label="Spent (last 30 days)" value={formatCents(totals.cost)} accent />
      </div>

      <div className="card overflow-x-auto">
        <h2 className="font-semibold mb-3">Recent calls</h2>
        {logs.length === 0 ? (
          <p className="text-sm text-zinc-500">No usage yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-zinc-500 border-b border-border">
              <tr><th className="text-left py-2">When</th><th className="text-left">Model</th><th className="text-left">Tokens</th><th className="text-left">Status</th><th className="text-right">Cost</th></tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-b border-border/40">
                  <td className="py-2 text-zinc-400">{new Date(l.createdAt).toLocaleString()}</td>
                  <td className="font-mono text-xs">{l.model.replace(/^fm-council(:|-)/, 'achilles$1').replace(/^fm-council$/, 'achilles')}</td>
                  <td>{l.inputTokens} in · {l.outputTokens} out</td>
                  <td className={l.status >= 200 && l.status < 300 ? 'text-success' : 'text-danger'}>
                    {l.status}{l.errorCode ? ` · ${l.errorCode}` : ''}
                  </td>
                  <td className="text-right">{formatCents(l.costCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="card">
      <div className="text-zinc-400 text-sm">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${accent ? 'text-accent' : ''}`}>{value}</div>
    </div>
  )
}
