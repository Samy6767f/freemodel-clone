import Link from 'next/link'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { features } from '@/lib/env'
import { formatCents } from '@/lib/pricing'
import { planFor } from '@/lib/plans'
import BillingClient from './BillingClient'

export default async function BillingPage({ searchParams }: { searchParams: { preset?: string } }) {
  const user = await requireUser()
  const txs = await prisma.billingTransaction.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 30,
  })

  // Amount is now driven by the plan flow — Plans page deep-links here with
  // ?preset=N. Fallback to $10 if someone hits /dashboard/billing directly.
  const presetRaw = parseInt(searchParams.preset ?? '', 10)
  const amount = Number.isFinite(presetRaw) ? Math.max(10, Math.min(10_000, presetRaw)) : 10

  // Which tier does this amount land them on, after credit?
  const futureLifetime = user.lifetimePaidCents + amount * 100
  const currentPlan = planFor(user.lifetimePaidCents)
  const projectedPlan = planFor(futureLifetime)
  const isUpgrade = projectedPlan.id !== currentPlan.id

  return (
    <div className="space-y-6">
      {/* Hero — what you're buying, not 'top up' */}
      <div className="card card-glow relative overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none opacity-40"
          style={{ background: 'radial-gradient(circle at 80% 0%, rgba(255,107,53,0.25), transparent 60%)' }}
          aria-hidden
        />
        <div className="relative grid md:grid-cols-2 gap-6 items-center">
          <div>
            <div className="eyebrow mb-2">paying</div>
            <div className="display text-7xl text-gold">${amount}</div>
            <div className="mt-2 text-sm text-ivory/55">
              credited to your balance the moment payment confirms
            </div>
            {isUpgrade && (
              <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-success/10 border border-success/40 text-xs font-mono text-success">
                <span>✦</span>
                <span>unlocks {projectedPlan.name} tier</span>
              </div>
            )}
            {amount === 10 && !isUpgrade && (
              <Link href="/plans" className="mt-4 inline-block text-xs font-mono text-bronze hover:text-gold">
                ← back to plans · pick a larger tier
              </Link>
            )}
          </div>
          <div className="text-sm text-ivory/60 leading-relaxed space-y-2">
            <div className="flex justify-between border-b border-border/60 pb-2">
              <span className="text-ivory/45">current balance</span>
              <span className="font-mono text-ivory/85">{formatCents(user.balanceCents)}</span>
            </div>
            <div className="flex justify-between border-b border-border/60 pb-2">
              <span className="text-ivory/45">after payment</span>
              <span className="font-mono text-gold">{formatCents(user.balanceCents + amount * 100)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ivory/45">current tier</span>
              <span className="font-mono text-ivory/85">{currentPlan.name}</span>
            </div>
            {isUpgrade && (
              <div className="flex justify-between">
                <span className="text-ivory/45">new tier</span>
                <span className="font-mono text-gold">{projectedPlan.name}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <BillingClient cryptoEnabled={features.crypto} amountUsd={amount} />

      <TransactionsCard txs={txs} />
    </div>
  )
}

function TransactionsCard({ txs }: { txs: any[] }) {
  return (
    <div className="card">
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="eyebrow">ledger</div>
          <div className="text-sm text-ivory/55 mt-0.5">Every move on your account.</div>
        </div>
        <div className="text-[10px] font-mono text-ivory/40">last {txs.length}</div>
      </div>
      {txs.length === 0 ? (
        <div className="text-center py-10 text-ivory/40">
          <div className="text-4xl mb-2 opacity-50">∅</div>
          <div className="text-sm">No transactions yet.</div>
        </div>
      ) : (
        <div className="space-y-1">
          {txs.map((t) => (
            <TxRow key={t.id} t={t} />
          ))}
        </div>
      )}
    </div>
  )
}

function TxRow({ t }: { t: any }) {
  const positive = t.amountCents >= 0
  const kindMeta = kindLabel(t.kind, t.payCurrency)
  const statusMeta = statusBadge(t.status)
  return (
    <div className="flex items-center gap-3 py-2.5 px-3 rounded-md hover:bg-panel2/60 transition group">
      <div className={`w-9 h-9 flex-shrink-0 rounded-md flex items-center justify-center font-display text-lg border ${kindMeta.tone}`}>
        {kindMeta.glyph}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-ivory/90">{kindMeta.label}</span>
          <span className={`text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border ${statusMeta}`}>
            {t.status}
          </span>
        </div>
        <div className="text-[11px] font-mono text-ivory/40 mt-0.5">
          {new Date(t.createdAt).toLocaleString()}
        </div>
      </div>
      <div className={`text-right font-mono ${positive ? 'text-success' : 'text-ivory/70'}`}>
        <div className="text-base">
          {positive ? '+' : '−'}${(Math.abs(t.amountCents) / 100).toFixed(t.amountCents % 100 === 0 ? 2 : 4)}
        </div>
      </div>
    </div>
  )
}

function kindLabel(kind: string, payCurrency: string | null) {
  switch (kind) {
    case 'crypto':       return { label: payCurrency ? `Crypto · ${payCurrency.replace('TRC20','').replace('BEP20','').replace('ERC20','')}` : 'Crypto', glyph: '◈', tone: 'border-info/40 text-info bg-info/5' }
    case 'upi':          return { label: 'UPI top-up',           glyph: '₹', tone: 'border-bronze/40 text-bronze bg-bronze/5' }
    case 'usage':        return { label: 'Council usage',        glyph: '⚡', tone: 'border-ivory/20 text-ivory/60 bg-ivory/5' }
    case 'referral':     return { label: 'Referral bonus',       glyph: '⛓', tone: 'border-gold/40 text-gold bg-gold/5' }
    case 'signup_bonus': return { label: 'Welcome bonus',        glyph: '✦', tone: 'border-gold/40 text-gold bg-gold/5' }
    case 'admin_adjust': return { label: 'Admin adjustment',     glyph: '⚙', tone: 'border-ivory/20 text-ivory/60 bg-ivory/5' }
    default:             return { label: kind.replace(/_/g, ' '),glyph: '·', tone: 'border-border text-ivory/40' }
  }
}

function statusBadge(s: string): string {
  if (s === 'completed') return 'text-success border-success/30 bg-success/5'
  if (s === 'pending')   return 'text-gold border-gold/30 bg-gold/5'
  if (s === 'failed')    return 'text-danger border-danger/30 bg-danger/5'
  return 'text-ivory/40 border-border'
}
