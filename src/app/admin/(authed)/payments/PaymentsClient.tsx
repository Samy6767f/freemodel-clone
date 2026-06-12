'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Row = {
  id: number; userEmail: string; kind: string; status: string;
  amountCents: number; amountFormatted: string;
  note: string | null; payCurrency: string | null; payAmount: string | null;
  proofUrl: string | null; externalId: string | null; createdAt: string;
}

export default function PaymentsClient({ initial }: { initial: Row[] }) {
  const router = useRouter()
  const [filter, setFilter] = useState<'all' | 'pending' | 'completed'>('pending')
  const [openProof, setOpenProof] = useState<string | null>(null)

  const visible = initial.filter((t) => filter === 'all' ? true : t.status === filter)

  async function decide(id: number, action: 'approve' | 'reject') {
    const r = await fetch(`/api/admin/payments/${id}/${action}`, { method: 'POST' })
    if (r.ok) router.refresh(); else alert((await r.json())?.error?.message ?? 'Failed')
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Payments</h1>
        <div className="flex gap-2 text-sm">
          {(['pending', 'completed', 'all'] as const).map((k) => (
            <button key={k}
              onClick={() => setFilter(k)}
              className={`px-3 py-1.5 rounded ${filter === k ? 'border border-accent text-accent' : 'border border-border text-zinc-400 hover:text-white'}`}>
              {k}
            </button>
          ))}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-zinc-500 border-b border-border">
            <tr>
              <th className="text-left py-2">When</th>
              <th className="text-left">User</th>
              <th className="text-left">Kind</th>
              <th className="text-left">Status</th>
              <th className="text-right">Amount</th>
              <th className="text-left">Detail</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((t) => (
              <tr key={t.id} className="border-b border-border/40 align-top">
                <td className="py-2 text-zinc-400">{new Date(t.createdAt).toLocaleString()}</td>
                <td>{t.userEmail}</td>
                <td>{t.kind}</td>
                <td>{t.status}</td>
                <td className="text-right">{t.amountFormatted}</td>
                <td className="text-xs text-zinc-400">
                  {t.payCurrency && <div>{t.payAmount} {t.payCurrency}</div>}
                  {t.externalId && <div className="font-mono">{t.externalId.slice(0, 16)}…</div>}
                  {t.note && <div>{t.note}</div>}
                  {t.proofUrl && (
                    <button onClick={() => setOpenProof(t.proofUrl)} className="text-accent hover:underline">View proof</button>
                  )}
                </td>
                <td className="text-right space-x-2">
                  {t.kind === 'upi' && t.status === 'pending' && (
                    <>
                      <button onClick={() => decide(t.id, 'approve')} className="text-success text-xs hover:underline">Approve</button>
                      <button onClick={() => decide(t.id, 'reject')} className="text-danger text-xs hover:underline">Reject</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {openProof && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-6 z-50" onClick={() => setOpenProof(null)}>
          <img src={openProof} alt="proof" className="max-h-[90vh] max-w-full rounded" />
        </div>
      )}
    </div>
  )
}
