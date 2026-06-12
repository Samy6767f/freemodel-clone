'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Row = { id: number; email: string; body: string; status: string; createdAt: string }

export default function SupportClient({ initial }: { initial: Row[] }) {
  const router = useRouter()
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const visible = initial.filter((m) => filter === 'open' ? m.status === 'open' : true)

  async function resolve(id: number) {
    await fetch(`/api/admin/support/${id}/resolve`, { method: 'POST' })
    router.refresh()
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Support</h1>
        <div className="flex gap-2 text-sm">
          {(['open', 'all'] as const).map((k) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`px-3 py-1.5 rounded ${filter === k ? 'border border-accent text-accent' : 'border border-border text-zinc-400 hover:text-white'}`}>
              {k}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {visible.length === 0 ? (
          <div className="card text-sm text-zinc-500">No messages.</div>
        ) : visible.map((m) => (
          <div key={m.id} className="card">
            <div className="flex justify-between items-start">
              <div>
                <div className="font-medium">{m.email}</div>
                <div className="text-xs text-zinc-500">{new Date(m.createdAt).toLocaleString()}</div>
              </div>
              <div className="text-right">
                <span className={`text-xs ${m.status === 'open' ? 'text-amber-400' : 'text-zinc-500'}`}>{m.status}</span>
                {m.status === 'open' && (
                  <button onClick={() => resolve(m.id)} className="block mt-2 text-success text-xs hover:underline">
                    Mark resolved
                  </button>
                )}
              </div>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm">{m.body}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
