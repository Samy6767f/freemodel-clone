'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Row = {
  id: number; email: string; name: string | null;
  balanceCents: number; balanceFormatted: string;
  isBanned: boolean; isAdmin: boolean; referralCode: string;
  keys: number; usage: number; createdAt: string;
}

export default function UsersClient({ initialUsers, initialQ }: { initialUsers: Row[]; initialQ: string }) {
  const router = useRouter()
  const [q, setQ] = useState(initialQ)
  const [users] = useState<Row[]>(initialUsers)

  async function adjust(id: number) {
    const v = prompt('Adjust balance by (USD cents — negative to deduct):')
    if (!v) return
    const amt = parseInt(v, 10)
    if (!Number.isFinite(amt)) return alert('Bad amount')
    const note = prompt('Note (shown in transaction list):') ?? ''
    const r = await fetch(`/api/admin/users/${id}/adjust`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountCents: amt, note }),
    })
    if (r.ok) router.refresh(); else alert((await r.json())?.error?.message ?? 'Failed')
  }

  async function ban(id: number, banned: boolean) {
    const r = await fetch(`/api/admin/users/${id}/ban`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ banned }),
    })
    if (r.ok) router.refresh()
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Users</h1>
        <form action="/admin/users" method="get" className="flex gap-2">
          <input className="input" name="q" placeholder="search email…" defaultValue={q} />
          <button className="btn btn-secondary">Search</button>
        </form>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-zinc-500 border-b border-border">
            <tr><th className="text-left py-2">Email</th><th className="text-left">Balance</th><th className="text-left">Keys / calls</th><th className="text-left">Joined</th><th /></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-border/40">
                <td className="py-2">
                  <div>{u.email} {u.isAdmin && <span className="text-accent text-xs">admin</span>}</div>
                  <div className="text-xs text-zinc-500 font-mono">ref: {u.referralCode}</div>
                </td>
                <td className={u.balanceCents <= 0 ? 'text-danger' : ''}>{u.balanceFormatted}</td>
                <td>{u.keys} / {u.usage}</td>
                <td className="text-zinc-400">{new Date(u.createdAt).toLocaleDateString()}</td>
                <td className="text-right space-x-2">
                  <button onClick={() => adjust(u.id)} className="text-xs text-accent hover:underline">Adjust</button>
                  <button onClick={() => ban(u.id, !u.isBanned)} className="text-xs text-danger hover:underline">
                    {u.isBanned ? 'Unban' : 'Ban'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
