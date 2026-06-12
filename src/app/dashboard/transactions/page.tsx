import Link from 'next/link'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'

/** /dashboard/transactions — all the user's payment-side transactions
 *  (top-ups, signup bonus, referral bonus, manual credits). Usage debits
 *  live in /dashboard/logs. */
export default async function TransactionsPage() {
  const user = await requireUser()

  const tx = await prisma.billingTransaction.findMany({
    where: { userId: user.id, kind: { not: 'usage' } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  })

  const totalIn = tx.filter((t) => t.amountCents > 0).reduce((s, t) => s + t.amountCents, 0)

  const KIND_LABEL: Record<string, string> = {
    signup_bonus:    'Signup bonus',
    referral_bonus:  'Referral bonus',
    topup:           'Top-up',
    manual_credit:   'Manual credit',
    refund:          'Refund',
    chargeback:      'Chargeback',
  }
  const statusPill = (s: string) => {
    const t = s.toLowerCase()
    if (['completed', 'done', 'paid', 'confirmed', 'success'].includes(t))
      return <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-success/20 text-success border border-success/30">done</span>
    if (['pending', 'processing', 'waiting', 'submitted'].includes(t))
      return <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-gold/15 text-gold border border-gold/30">pending</span>
    if (['failed', 'rejected', 'cancelled', 'canceled', 'expired'].includes(t))
      return <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-danger/20 text-danger border border-danger/30">{t}</span>
    return <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-ivory/10 text-ivory/60 border border-border">{t}</span>
  }
  const method = (t: typeof tx[number]) => {
    // Infer payment method from payCurrency or note.
    const cur = t.payCurrency?.toLowerCase() ?? ''
    if (cur === 'inr' || /upi/i.test(t.note ?? '')) return 'UPI'
    if (cur && cur !== 'usd') return cur.toUpperCase() + ' (crypto)'
    if (t.kind === 'signup_bonus') return '—'
    if (t.kind === 'referral_bonus') return '—'
    return 'USD'
  }
  const proofLink = (t: typeof tx[number]) => {
    const url = t.proofUrl?.trim()
    if (url) {
      // Normalize: bare paths get a leading slash, schemes are kept as-is.
      // We refuse javascript:/data: URIs to avoid XSS.
      let safe = url
      if (/^javascript:|^data:/i.test(safe)) safe = ''
      else if (!/^https?:\/\//i.test(safe) && !safe.startsWith('/')) safe = '/' + safe
      const isImg = /\.(jpe?g|png|webp|gif)$/i.test(safe)
      const isPdf = /\.pdf$/i.test(safe)
      if (safe) {
        return (
          <a href={safe} target="_blank" rel="noopener noreferrer"
             className="text-bronze hover:text-gold underline-offset-2 hover:underline">
            {isImg ? '📷 view proof' : isPdf ? '📄 invoice' : '🔗 view'} ↗
          </a>
        )
      }
    }
    if (t.externalId) {
      // Crypto txn IDs / NowPayments invoice IDs — link to a blockchain
      // explorer or to NowPayments invoice viewer when we can guess the kind.
      const id = t.externalId
      let href: string | null = null
      if (/^[0-9a-f]{64}$/i.test(id))      href = `https://www.blockchain.com/btc/tx/${id}`
      else if (/^0x[0-9a-f]{40,}$/i.test(id)) href = `https://etherscan.io/tx/${id}`
      else if (/^[A-Z0-9]{8,12}$/.test(id))  href = `https://nowpayments.io/payment/?iid=${id}`
      if (href) {
        return (
          <a href={href} target="_blank" rel="noopener noreferrer"
             className="text-bronze hover:text-gold underline-offset-2 hover:underline font-mono text-[10px]">
            {id.slice(0, 14)}… ↗
          </a>
        )
      }
      return <span className="font-mono text-[10px] text-ivory/50" title={id}>{id.slice(0, 18)}…</span>
    }
    return <span className="text-ivory/30">—</span>
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">§ transactions</div>
        <h1 className="display text-4xl">Payments &amp; credits</h1>
        <p className="mt-2 text-sm text-ivory/55">
          Top-ups, bonuses, and refunds. Usage debits live in <Link href="/dashboard/logs" className="text-bronze hover:text-gold">logs →</Link>.
        </p>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <div className="card">
          <div className="eyebrow">total credited</div>
          <div className="mt-1 text-2xl font-mono text-success">+{formatCents(totalIn)}</div>
        </div>
        <div className="card">
          <div className="eyebrow">balance</div>
          <div className="mt-1 text-2xl font-mono text-gold">${(user.balanceCents / 100).toFixed(4)}</div>
        </div>
        <div className="card">
          <div className="eyebrow">payments count</div>
          <div className="mt-1 text-2xl font-mono text-ivory/85">{tx.length}</div>
        </div>
      </div>

      {tx.length === 0 ? (
        <div className="card text-center py-12">
          <div className="text-3xl mb-2 opacity-50">∅</div>
          <p className="text-sm text-ivory/60">No payments yet. You have the $1 signup bonus.</p>
          <Link href="/plans" className="btn btn-primary mt-4 inline-block">Add credit →</Link>
        </div>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-ivory/40 border-b border-border/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Date</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Type</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Method</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider">Proof / Invoice</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider text-right">Amount</th>
                <th className="px-4 py-3 font-mono text-[10px] uppercase tracking-wider text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {tx.map((t) => {
                const isCredit = t.amountCents >= 0
                return (
                  <tr key={t.id} className="border-b border-border/30 hover:bg-panel2/40 transition">
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/70 whitespace-nowrap">
                      {new Date(t.completedAt ?? t.createdAt).toLocaleString([], {
                        year: 'numeric', month: 'short', day: '2-digit',
                        hour: '2-digit', minute: '2-digit', hour12: false,
                      })}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-ivory/85">{KIND_LABEL[t.kind] ?? t.kind.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ivory/65">{method(t)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{proofLink(t)}</td>
                    <td className={`px-4 py-2.5 font-mono text-sm text-right whitespace-nowrap ${isCredit ? 'text-success' : 'text-ivory/70'}`}>
                      {isCredit ? '+' : '-'}{formatCents(Math.abs(t.amountCents))}
                    </td>
                    <td className="px-4 py-2.5 text-right">{statusPill(t.status)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="text-center text-xs text-ivory/40">
        Need to top up? <Link href="/plans" className="text-bronze hover:text-gold">See tiers →</Link>
      </div>
    </div>
  )
}
