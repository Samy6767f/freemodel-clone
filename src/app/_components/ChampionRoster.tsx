'use client'

import { useState } from 'react'

// Champion Roster — fighting-game-style character select. Each champion is a
// portrait card with stats. Hovering reveals the archetype crew with arc
// indicators; the focused card raises and glows.
//
// Why this design: the brain/Pantheon felt clinical. A roster grid feels like
// you're picking a team — it draws the eye, invites interaction, and signals
// "this is a real squad of specialists" without literally drawing a brain.

type Champion = {
  id: string
  name: string
  arena: string
  role: string
  glyph: string
  archetype: 'reasoner' | 'coder' | 'creative' | 'vision' | 'translator' | 'researcher' | 'speedster' | 'tool' | 'longctx'
  /** 0-100. Decorative — communicates the champion's signature strengths. */
  stats: { speed: number; depth: number; scale: number }
  /** Featured champions get a bigger card. */
  size?: 'lg' | 'md' | 'sm'
}

const ARCH_TONE: Record<Champion['archetype'], { hex: string; rgb: string; label: string }> = {
  reasoner:   { hex: '#ff6b35', rgb: 'rgba(255,107,53,', label: 'reasoner' },
  coder:      { hex: '#c8763d', rgb: 'rgba(200,118,61,', label: 'coder' },
  creative:   { hex: '#f0c87d', rgb: 'rgba(240,200,125,', label: 'creative' },
  vision:     { hex: '#8ab4f8', rgb: 'rgba(138,180,248,', label: 'vision' },
  translator: { hex: '#34d399', rgb: 'rgba(52,211,153,', label: 'translator' },
  researcher: { hex: '#f7f0e0', rgb: 'rgba(247,240,224,', label: 'researcher' },
  speedster:  { hex: '#ff8a5b', rgb: 'rgba(255,138,91,', label: 'speedster' },
  tool:       { hex: '#a8b5c7', rgb: 'rgba(168,181,199,', label: 'tool' },
  longctx:    { hex: '#c9c2d4', rgb: 'rgba(201,194,212,', label: 'longctx' },
}

// Star champions (lg) on top, the rest in a grid below.
const ROSTER: Champion[] = [
  // ── Front row: the headliners ─────────────────────────────
  { id: 'achilles', name: 'Achilles', arena: 'The Voice',         role: 'Synthesizer · streams verdicts',
    glyph: '⚔', archetype: 'speedster', stats: { speed: 95, depth: 60, scale: 70 }, size: 'lg' },
  { id: 'oracle',   name: 'Oracle',   arena: 'Oracle\'s Chamber', role: 'Deep reasoner · 1.6T MoE',
    glyph: '☉', archetype: 'reasoner',  stats: { speed: 30, depth: 99, scale: 95 }, size: 'lg' },
  { id: 'themis',   name: 'Themis',   arena: 'The Judge',         role: 'Ranks every answer',
    glyph: '⚖', archetype: 'researcher',stats: { speed: 85, depth: 75, scale: 60 }, size: 'lg' },

  // ── Middle row: archetype leads ─────────────────────────
  { id: 'vulcan',    name: 'Vulcan',    arena: 'Great Forge',          role: 'Multi-file code · agentic',
    glyph: '⚒', archetype: 'coder',     stats: { speed: 55, depth: 85, scale: 90 } },
  { id: 'demeter',   name: 'Demeter',   arena: 'Muses\' Atelier',      role: 'Creative writing',
    glyph: '✺', archetype: 'creative',  stats: { speed: 60, depth: 70, scale: 75 } },
  { id: 'apollo',    name: 'Apollo',    arena: 'Akashic Vault',        role: 'Long context · 1M tokens',
    glyph: '☀', archetype: 'longctx',   stats: { speed: 50, depth: 75, scale: 95 } },
  { id: 'zeus',      name: 'Zeus',      arena: 'Library of Alexandria',role: 'Research synthesis · 405B',
    glyph: '♆', archetype: 'researcher',stats: { speed: 45, depth: 85, scale: 95 } },
  { id: 'iris',      name: 'Iris',      arena: 'Watchtower',           role: 'Vision · OCR',
    glyph: '◉', archetype: 'vision',    stats: { speed: 70, depth: 65, scale: 70 } },
  { id: 'lao_zi',    name: 'Lao Zi',    arena: 'Tower of Babel',       role: 'Translator · 100+ langs',
    glyph: '⇆', archetype: 'translator',stats: { speed: 65, depth: 70, scale: 80 } },

  // ── Back row: supporting cast ────────────────────────────
  { id: 'daedalus',  name: 'Daedalus',  arena: 'Forge',                role: 'Short code',
    glyph: '⌬', archetype: 'coder',     stats: { speed: 80, depth: 60, scale: 55 }, size: 'sm' },
  { id: 'pythia',    name: 'Pythia',    arena: 'MiniMax M2.7',         role: 'Mystic creative',
    glyph: '☾', archetype: 'creative',  stats: { speed: 50, depth: 75, scale: 80 }, size: 'sm' },
  { id: 'mnemosyne', name: 'Mnemosyne', arena: 'Jamba 1.7',            role: 'Long memory · Mamba',
    glyph: '⟆', archetype: 'longctx',   stats: { speed: 55, depth: 65, scale: 85 }, size: 'sm' },
  { id: 'helios',    name: 'Helios',    arena: 'Armoury',              role: 'Tool calls · JSON',
    glyph: '⌘', archetype: 'tool',      stats: { speed: 75, depth: 60, scale: 65 }, size: 'sm' },
  { id: 'perseus',   name: 'Perseus',   arena: 'Llama-4 Maverick',     role: 'Image reasoning',
    glyph: '◈', archetype: 'vision',    stats: { speed: 60, depth: 70, scale: 80 }, size: 'sm' },
  { id: 'hermes',    name: 'Hermes',    arena: 'Skirmish · router',    role: 'Picks the arena',
    glyph: '⚡', archetype: 'speedster', stats: { speed: 99, depth: 30, scale: 30 }, size: 'sm' },
  { id: 'olympus',   name: 'Olympus',   arena: 'Geometers\' Hall',     role: 'Math · 550B reasoning',
    glyph: '∑', archetype: 'reasoner',  stats: { speed: 30, depth: 95, scale: 95 }, size: 'sm' },
  { id: 'tribunal',  name: 'Tribunal',  arena: 'Cohere rerank',        role: 'Three-judge rerank',
    glyph: '☱', archetype: 'researcher',stats: { speed: 80, depth: 70, scale: 60 }, size: 'sm' },
]

export default function ChampionRoster() {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const hovered = ROSTER.find((c) => c.id === hoverId) ?? null
  const crew = hovered ? ROSTER.filter((c) => c.archetype === hovered.archetype && c.id !== hovered.id) : []
  const crewIds = new Set(crew.map((c) => c.id))

  const headliners = ROSTER.filter((c) => c.size === 'lg')
  const seconds    = ROSTER.filter((c) => !c.size)
  const supporting = ROSTER.filter((c) => c.size === 'sm')

  return (
    <div onMouseLeave={() => setHoverId(null)}>
      {/* ─── Headliners ─────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        {headliners.map((c) => (
          <CardLarge
            key={c.id}
            c={c}
            isHovered={hoverId === c.id}
            isCrew={crewIds.has(c.id)}
            isOther={hoverId !== null && hoverId !== c.id && !crewIds.has(c.id)}
            onHover={setHoverId}
          />
        ))}
      </div>

      {/* ─── Middle row ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 mb-3">
        {seconds.map((c) => (
          <CardMid
            key={c.id}
            c={c}
            isHovered={hoverId === c.id}
            isCrew={crewIds.has(c.id)}
            isOther={hoverId !== null && hoverId !== c.id && !crewIds.has(c.id)}
            onHover={setHoverId}
          />
        ))}
      </div>

      {/* ─── Supporting ─────────────────────────────────────── */}
      <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
        {supporting.map((c) => (
          <CardSmall
            key={c.id}
            c={c}
            isHovered={hoverId === c.id}
            isCrew={crewIds.has(c.id)}
            isOther={hoverId !== null && hoverId !== c.id && !crewIds.has(c.id)}
            onHover={setHoverId}
          />
        ))}
      </div>

      {/* ─── Detail panel ───────────────────────────────────── */}
      <div className="mt-6 min-h-[88px]">
        {hovered ? (
          <div className="card flex items-center gap-4">
            <div
              className="w-14 h-14 rounded-md flex items-center justify-center font-display text-3xl"
              style={{
                background: `linear-gradient(135deg, ${ARCH_TONE[hovered.archetype].rgb}0.15), ${ARCH_TONE[hovered.archetype].rgb}0.02))`,
                color: ARCH_TONE[hovered.archetype].hex,
                border: `1px solid ${ARCH_TONE[hovered.archetype].rgb}0.4)`,
              }}
            >
              {hovered.glyph}
            </div>
            <div className="flex-1 min-w-0">
              <div className="eyebrow">{hovered.arena}</div>
              <div className="flex items-baseline gap-3">
                <span className="display text-2xl text-ivory">{hovered.name}</span>
                <span className="font-mono text-[10px] uppercase tracking-widest" style={{ color: ARCH_TONE[hovered.archetype].hex }}>
                  · {hovered.role}
                </span>
              </div>
              {crew.length > 0 && (
                <div className="mt-1 text-xs text-ivory/55">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-ivory/40">crew · {ARCH_TONE[hovered.archetype].label}</span>
                  <span className="ml-2">{crew.map((c) => c.name).join(' · ')}</span>
                </div>
              )}
            </div>
            <Stats stats={hovered.stats} tone={ARCH_TONE[hovered.archetype].hex} />
          </div>
        ) : (
          <div className="card text-center py-6 text-ivory/40">
            <div className="text-sm">Hover any champion. The rest of their crew lights up.</div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─────────────────────── card sizes ───────────────────────

function CardLarge({ c, isHovered, isCrew, isOther, onHover }: CardProps) {
  const tone = ARCH_TONE[c.archetype]
  return (
    <div
      onMouseEnter={() => onHover(c.id)}
      className={`relative rounded-xl p-5 cursor-pointer transition-all duration-300 overflow-hidden ${
        isOther ? 'opacity-30' : ''
      } ${isHovered ? '-translate-y-1.5' : ''}`}
      style={{
        background: isHovered
          ? `linear-gradient(160deg, ${tone.rgb}0.18), ${tone.rgb}0.02))`
          : `linear-gradient(160deg, ${tone.rgb}0.08), rgba(15,14,18,0.85))`,
        border: `1px solid ${isHovered || isCrew ? tone.hex : 'rgba(36,32,45,1)'}`,
        boxShadow: isHovered
          ? `0 0 0 1px ${tone.rgb}0.4), 0 16px 50px -8px ${tone.rgb}0.3)`
          : `0 4px 24px -6px rgba(0,0,0,0.6)`,
      }}
    >
      <div className="flex items-start gap-4">
        <div
          className="w-16 h-16 rounded-lg flex items-center justify-center font-display text-4xl shrink-0"
          style={{ background: `${tone.rgb}0.12)`, color: tone.hex, border: `1px solid ${tone.rgb}0.4)` }}
        >
          {c.glyph}
        </div>
        <div className="flex-1 min-w-0">
          <div className="eyebrow text-[10px]" style={{ color: tone.hex }}>{c.arena}</div>
          <div className="display text-2xl text-ivory leading-tight">{c.name}</div>
          <div className="font-mono text-[10px] text-ivory/45 uppercase tracking-widest mt-0.5">{c.role}</div>
        </div>
      </div>
      <div className="mt-4">
        <Stats stats={c.stats} tone={tone.hex} compact />
      </div>
    </div>
  )
}

function CardMid({ c, isHovered, isCrew, isOther, onHover }: CardProps) {
  const tone = ARCH_TONE[c.archetype]
  return (
    <div
      onMouseEnter={() => onHover(c.id)}
      className={`relative rounded-lg p-3 cursor-pointer transition-all duration-300 ${
        isOther ? 'opacity-30' : ''
      } ${isHovered ? '-translate-y-1' : ''}`}
      style={{
        background: isHovered ? `${tone.rgb}0.12)` : 'rgba(15,14,18,0.7)',
        border: `1px solid ${isHovered || isCrew ? tone.hex : 'rgba(36,32,45,1)'}`,
        boxShadow: isHovered ? `0 12px 40px -8px ${tone.rgb}0.3)` : 'none',
      }}
    >
      <div className="flex items-center gap-3">
        <div
          className="w-10 h-10 rounded-md flex items-center justify-center font-display text-2xl shrink-0"
          style={{ background: `${tone.rgb}0.12)`, color: tone.hex, border: `1px solid ${tone.rgb}0.3)` }}
        >
          {c.glyph}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-display text-lg text-ivory leading-tight truncate">{c.name}</div>
          <div className="font-mono text-[9px] text-ivory/45 uppercase tracking-wider truncate">{c.arena}</div>
        </div>
      </div>
    </div>
  )
}

function CardSmall({ c, isHovered, isCrew, isOther, onHover }: CardProps) {
  const tone = ARCH_TONE[c.archetype]
  return (
    <div
      onMouseEnter={() => onHover(c.id)}
      className={`relative rounded-md p-2 cursor-pointer transition-all duration-300 text-center ${
        isOther ? 'opacity-30' : ''
      } ${isHovered ? '-translate-y-1' : ''}`}
      style={{
        background: isHovered ? `${tone.rgb}0.10)` : 'rgba(15,14,18,0.6)',
        border: `1px solid ${isHovered || isCrew ? tone.hex : 'rgba(36,32,45,1)'}`,
      }}
    >
      <div
        className="mx-auto w-9 h-9 rounded-md flex items-center justify-center font-display text-xl"
        style={{ color: tone.hex }}
      >
        {c.glyph}
      </div>
      <div className="font-mono text-[10px] text-ivory/85 mt-0.5 truncate">{c.name}</div>
    </div>
  )
}

function Stats({
  stats, tone, compact,
}: { stats: Champion['stats']; tone: string; compact?: boolean }) {
  const rows: [string, number][] = [
    ['speed', stats.speed],
    ['depth', stats.depth],
    ['scale', stats.scale],
  ]
  return (
    <div className={`flex gap-${compact ? 2 : 3}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="flex-1">
          <div className="flex items-baseline justify-between mb-0.5">
            <span className="font-mono text-[9px] uppercase tracking-widest text-ivory/40">{label}</span>
            <span className="font-mono text-[10px]" style={{ color: tone }}>{value}</span>
          </div>
          <div className="h-1 rounded-full bg-bg/60 overflow-hidden">
            <div className="h-full rounded-full transition-all duration-500"
                 style={{ width: `${value}%`, background: tone }} />
          </div>
        </div>
      ))}
    </div>
  )
}

type CardProps = {
  c: Champion
  isHovered: boolean
  isCrew: boolean
  isOther: boolean
  onHover: (id: string) => void
}
