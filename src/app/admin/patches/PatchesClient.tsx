'use client'

import { useState } from 'react'

type Patch = {
  id: number
  filePath: string
  newContent: string
  reason: string
  improvementGoal: string
  bossPersona: string
  status: string
  commitSha: string | null
  commitMessage: string | null
  rejectedReason: string | null
  createdAt: string
}

export default function PatchesClient({ initial }: { initial: Patch[] }) {
  const [patches, setPatches] = useState<Patch[]>(initial)
  const [busy, setBusy] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function act(id: number, action: 'approve' | 'reject', rejectedReason?: string) {
    setBusy(id); setErr(null)
    try {
      const r = await fetch('/api/admin/patches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, rejectedReason }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Request failed')
      setPatches((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                status: action === 'approve' ? 'approved' : 'rejected',
                rejectedReason: rejectedReason ?? p.rejectedReason,
                commitSha: j.commitSha ?? p.commitSha,
                commitMessage: j.commitMessage ?? p.commitMessage,
              }
            : p
        )
      )
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(null)
    }
  }

  const pending = patches.filter((p) => p.status === 'pending')
  const done = patches.filter((p) => p.status !== 'pending')

  return (
    <div className="space-y-6">
      {err && (
        <div className="card border-danger/40 bg-danger/5 text-danger text-sm px-4 py-3">
          {err}
        </div>
      )}

      {patches.length === 0 && (
        <div className="card text-center py-12 text-ivory/50">
          <div className="text-3xl mb-2 opacity-40">✓</div>
          <div>No patches found.</div>
        </div>
      )}

      {pending.length > 0 && (
        <section className="space-y-4">
          <div className="eyebrow">pending review · {pending.length}</div>
          {pending.map((p) => (
            <PatchCard key={p.id} patch={p} busy={busy} onAct={act} />
          ))}
        </section>
      )}

      {done.length > 0 && (
        <section className="space-y-4">
          <div className="eyebrow mt-4">completed · {done.length}</div>
          {done.map((p) => (
            <PatchCard key={p.id} patch={p} busy={busy} onAct={act} />
          ))}
        </section>
      )}
    </div>
  )
}

function PatchCard({
  patch,
  busy,
  onAct,
}: {
  patch: Patch
  busy: number | null
  onAct: (id: number, action: 'approve' | 'reject', reason?: string) => void
}) {
  const [showDiff, setShowDiff] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')

  const isPending = patch.status === 'pending'
  const isApproved = patch.status === 'approved'
  const isBusy = busy === patch.id

  const statusColor = isApproved
    ? 'text-success'
    : patch.status === 'rejected'
    ? 'text-danger'
    : 'text-bronze'

  return (
    <div className="card space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-xs text-ivory/40 mb-1">
            {new Date(patch.createdAt).toLocaleString()}
          </div>
          <div className="font-mono text-sm text-gold truncate">{patch.filePath}</div>
          {patch.bossPersona && (
            <div className="text-[11px] text-ivory/40 font-mono mt-0.5">
              persona: {patch.bossPersona}
            </div>
          )}
        </div>
        <span className={`text-[11px] font-mono uppercase tracking-widest shrink-0 ${statusColor}`}>
          {patch.status}
        </span>
      </div>

      <div className="space-y-1.5 text-sm">
        {patch.reason && (
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-ivory/40">reason · </span>
            <span className="text-ivory/75">{patch.reason}</span>
          </div>
        )}
        {patch.improvementGoal && (
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-ivory/40">goal · </span>
            <span className="text-ivory/75">{patch.improvementGoal}</span>
          </div>
        )}
        {patch.rejectedReason && (
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-danger/70">rejected · </span>
            <span className="text-danger/80">{patch.rejectedReason}</span>
          </div>
        )}
        {patch.commitSha && (
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-ivory/40">commit · </span>
            <span className="font-mono text-xs text-success">{patch.commitSha.slice(0, 7)}</span>
            {patch.commitMessage && (
              <span className="text-ivory/50 text-xs ml-2">{patch.commitMessage}</span>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => setShowDiff((v) => !v)}
          className="btn btn-sm text-xs"
        >
          {showDiff ? 'hide diff' : 'view diff'}
        </button>

        {isPending && !rejecting && (
          <>
            <button
              onClick={() => onAct(patch.id, 'approve')}
              disabled={isBusy}
              className="btn btn-primary btn-sm text-xs"
            >
              {isBusy ? 'working…' : '✓ approve'}
            </button>
            <button
              onClick={() => setRejecting(true)}
              disabled={isBusy}
              className="btn btn-sm text-xs border-danger/40 text-danger hover:bg-danger/10"
            >
              ✕ reject
            </button>
          </>
        )}
      </div>

      {rejecting && isPending && (
        <div className="flex items-center gap-2">
          <input
            className="input flex-1 text-sm"
            placeholder="Reason for rejection (optional)"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          <button
            onClick={() => {
              onAct(patch.id, 'reject', rejectReason || undefined)
              setRejecting(false)
            }}
            disabled={isBusy}
            className="btn btn-sm text-xs border-danger/40 text-danger hover:bg-danger/10"
          >
            {isBusy ? 'working…' : 'confirm'}
          </button>
          <button
            onClick={() => setRejecting(false)}
            className="btn btn-sm text-xs"
          >
            cancel
          </button>
        </div>
      )}

      {showDiff && (
        <pre className="bg-panel2/60 rounded-md p-3 text-xs font-mono text-ivory/70 overflow-x-auto whitespace-pre-wrap border border-border/40 max-h-96">
          {patch.newContent}
        </pre>
      )}
    </div>
  )
}
