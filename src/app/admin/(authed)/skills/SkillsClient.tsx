'use client'

import { useEffect, useState } from 'react'

type Skill = {
  id: number
  category: string
  triggerKeywords: string
  description: string
  complexity: string
  strategy: string
  exampleStructure: string
  sourcePrompt: string
  sourcePersona: string
  doormanScore: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

const COMPLEXITY_COLOR: Record<string, string> = {
  basic:        'text-ivory/50',
  intermediate: 'text-bronze',
  advanced:     'text-gold',
  expert:       'text-success',
}

export default function SkillsClient() {
  const [skills, setSkills]   = useState<Skill[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr]         = useState<string | null>(null)
  const [busy, setBusy]       = useState<number | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)

  async function load() {
    setLoading(true); setErr(null)
    try {
      const r = await fetch('/api/admin/skills', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed to load skills')
      setSkills(j.skills ?? [])
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function toggle(id: number, isActive: boolean) {
    setBusy(id)
    try {
      const r = await fetch('/api/admin/skills', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ id, action: isActive ? 'disable' : 'enable' }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setSkills(prev => prev.map(s => s.id === id ? { ...s, isActive: !isActive } : s))
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(null)
    }
  }

  async function remove(id: number) {
    if (!confirm('Delete this skill permanently?')) return
    setBusy(id)
    try {
      const r = await fetch('/api/admin/skills', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ id, action: 'delete' }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setSkills(prev => prev.filter(s => s.id !== id))
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(null)
    }
  }

  if (loading) return <div className="text-ivory/40 text-sm font-mono animate-pulse">Loading skills...</div>

  const active   = skills.filter(s => s.isActive)
  const inactive = skills.filter(s => !s.isActive)

  return (
    <div className="space-y-6">
      {err && (
        <div className="card border-danger/40 bg-danger/5 text-danger text-sm px-4 py-3">{err}</div>
      )}

      <div className="flex items-center justify-between">
        <div className="text-sm text-ivory/50">
          <span className="text-ivory font-semibold">{skills.length}</span> skills total ·{' '}
          <span className="text-success font-semibold">{active.length}</span> active
        </div>
        <button onClick={load} className="btn btn-sm text-xs">↻ refresh</button>
      </div>

      {skills.length === 0 && (
        <div className="card text-center py-14 text-ivory/40">
          <div className="text-4xl mb-3 opacity-30">🧠</div>
          <div className="font-mono text-sm">No skills yet.</div>
          <div className="text-xs mt-1 text-ivory/30">Skills are synthesised automatically after each Observer cycle.</div>
        </div>
      )}

      {active.length > 0 && (
        <section className="space-y-3">
          <div className="eyebrow">active · {active.length}</div>
          {active.map(s => (
            <SkillCard
              key={s.id}
              skill={s}
              busy={busy}
              expanded={expanded === s.id}
              onExpand={() => setExpanded(expanded === s.id ? null : s.id)}
              onToggle={() => toggle(s.id, s.isActive)}
              onDelete={() => remove(s.id)}
            />
          ))}
        </section>
      )}

      {inactive.length > 0 && (
        <section className="space-y-3">
          <div className="eyebrow mt-4">disabled · {inactive.length}</div>
          {inactive.map(s => (
            <SkillCard
              key={s.id}
              skill={s}
              busy={busy}
              expanded={expanded === s.id}
              onExpand={() => setExpanded(expanded === s.id ? null : s.id)}
              onToggle={() => toggle(s.id, s.isActive)}
              onDelete={() => remove(s.id)}
            />
          ))}
        </section>
      )}
    </div>
  )
}

function SkillCard({
  skill, busy, expanded, onExpand, onToggle, onDelete,
}: {
  skill:    Skill
  busy:     number | null
  expanded: boolean
  onExpand: () => void
  onToggle: () => void
  onDelete: () => void
}) {
  const isBusy      = busy === skill.id
  const keywords    = skill.triggerKeywords.split(',').map(k => k.trim()).filter(Boolean)
  const complexColor = COMPLEXITY_COLOR[skill.complexity] ?? 'text-ivory/50'

  return (
    <div className={`card space-y-3 ${!skill.isActive ? 'opacity-50' : ''}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-ivory">{skill.category}</span>
            <span className={`text-[10px] font-mono uppercase tracking-widest ${complexColor}`}>
              {skill.complexity}
            </span>
            <span className="text-[10px] font-mono text-ivory/30">
              score {skill.doormanScore}/100
            </span>
          </div>
          <p className="text-sm text-ivory/60 mt-0.5">{skill.description}</p>
        </div>
        <div className="text-[10px] font-mono text-ivory/30 shrink-0 text-right">
          <div>{new Date(skill.createdAt).toLocaleDateString()}</div>
          <div className={skill.isActive ? 'text-success' : 'text-danger'}>
            {skill.isActive ? 'active' : 'disabled'}
          </div>
        </div>
      </div>

      {/* Keywords */}
      {keywords.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {keywords.map(kw => (
            <span key={kw} className="text-[10px] font-mono px-2 py-0.5 rounded bg-panel2/60 text-ivory/50 border border-border/30">
              {kw}
            </span>
          ))}
        </div>
      )}

      {/* Source */}
      <div className="text-xs text-ivory/40">
        <span className="font-mono text-ivory/25 uppercase tracking-widest">source · </span>
        [{skill.sourcePersona}] &ldquo;{skill.sourcePrompt.slice(0, 100)}{skill.sourcePrompt.length > 100 ? '…' : ''}&rdquo;
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={onExpand} className="btn btn-sm text-xs">
          {expanded ? 'hide strategy' : 'view strategy'}
        </button>
        <button
          onClick={onToggle}
          disabled={isBusy}
          className={`btn btn-sm text-xs ${skill.isActive ? 'border-ivory/20 text-ivory/60 hover:bg-panel2' : 'border-success/40 text-success hover:bg-success/10'}`}
        >
          {isBusy ? 'working…' : skill.isActive ? 'disable' : 'enable'}
        </button>
        <button
          onClick={onDelete}
          disabled={isBusy}
          className="btn btn-sm text-xs border-danger/30 text-danger/70 hover:bg-danger/10"
        >
          delete
        </button>
      </div>

      {/* Expanded strategy */}
      {expanded && (
        <div className="space-y-3 pt-1 border-t border-border/30">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-widest text-ivory/30 mb-1">Expert Strategy</div>
            <p className="text-sm text-ivory/75 whitespace-pre-wrap leading-relaxed">{skill.strategy}</p>
          </div>
          {skill.exampleStructure && (
            <div>
              <div className="text-[10px] font-mono uppercase tracking-widest text-ivory/30 mb-1">Ideal Response Structure</div>
              <pre className="text-xs font-mono text-ivory/60 bg-panel2/50 rounded p-3 border border-border/30 whitespace-pre-wrap overflow-x-auto">
                {skill.exampleStructure}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
