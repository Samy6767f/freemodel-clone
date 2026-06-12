import { prisma } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { features } from '@/lib/env'
import { formatCents } from '@/lib/pricing'

export default async function AdminOverview() {
  await requireAdmin()
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [
    users, keys, pendingUpi, pendingCrypto, totalRevenue, calls,
    councilCalls24h, councilRevenue,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.apiKey.count({ where: { revokedAt: null } }),
    prisma.billingTransaction.count({ where: { kind: 'upi', status: 'pending' } }),
    prisma.billingTransaction.count({ where: { kind: 'crypto', status: 'pending' } }),
    prisma.billingTransaction.aggregate({
      where: { status: 'completed', kind: { in: ['crypto', 'upi'] } },
      _sum: { amountCents: true },
    }),
    prisma.usageLog.count(),
    prisma.usageLog.count({ where: { model: { startsWith: 'fm-council' }, createdAt: { gte: since24h } } }),
    prisma.usageLog.aggregate({
      where: { model: { startsWith: 'fm-council' } },
      _sum: { costCents: true },
    }),
  ])

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Overview</h1>
      <div className="grid md:grid-cols-3 gap-4">
        <Stat label="Users" value={String(users)} />
        <Stat label="Active keys" value={String(keys)} />
        <Stat label="Total proxy calls" value={String(calls)} />
        <Stat label="Pending UPI proofs" value={String(pendingUpi)} accent={pendingUpi > 0} />
        <Stat label="Pending crypto invoices" value={String(pendingCrypto)} />
        <Stat label="Revenue (paid top-ups)" value={formatCents(totalRevenue._sum.amountCents ?? 0)} accent />
        <Stat label="Council calls (24h)" value={String(councilCalls24h)} accent={features.council} />
        <Stat label="Council revenue (lifetime)" value={formatCents(councilRevenue._sum.costCents ?? 0)} />
        <Stat label="Council status" value={features.council ? 'live' : 'unconfigured'} accent={features.council} />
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
