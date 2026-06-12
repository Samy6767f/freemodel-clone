'use client'

export type SportsEvent = {
  id: string
  name: string
  sport: string
  league: string
  home_team: string
  away_team: string
  home_score: string | null
  away_score: string | null
  status: string
  date: string
  venue?: string
}

export type SportsCardData = {
  ok: boolean
  query?: string
  events?: SportsEvent[]
  error?: string
}

function scoreDisplay(e: SportsEvent) {
  const hasScore = e.home_score !== null && e.away_score !== null
  if (!hasScore) return <span className="text-ivory/30 text-sm">vs</span>
  return (
    <div className="flex items-center gap-2 font-mono font-bold text-xl text-ivory">
      <span>{e.home_score}</span>
      <span className="text-ivory/30 text-sm">–</span>
      <span>{e.away_score}</span>
    </div>
  )
}

/** Finished states — score is final, badge is dim */
const FINISHED = new Set(['FT', 'AET', 'PEN', 'ABD', 'CANC', 'AWD', 'WO', 'POSTP'])
/** Upcoming states — no score yet */
const UPCOMING = new Set(['NS', 'TBD', 'PST', 'SUSP'])
/** In-progress — highlight green */
function isLive(status: string): boolean {
  if (!status) return false
  if (FINISHED.has(status) || UPCOMING.has(status)) return false
  // Numeric quarters / halves (1Q, 2H, 45+1, etc.), or explicit LIVE / HT / BT
  return /^(LIVE|HT|BT|\d)/.test(status)
}

function statusClass(status: string): string {
  if (!status) return 'text-ivory/30'
  if (FINISHED.has(status)) return 'text-ivory/35'
  if (isLive(status)) return 'text-emerald-400 animate-pulse'
  if (UPCOMING.has(status)) return 'text-amber-400/70'
  return 'text-gold'
}

export default function SportsCard({ data }: { data: SportsCardData }) {
  if (!data?.ok || !data.events?.length) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        No sports scores found{data?.query ? ` for "${data.query}"` : ''}.
      </div>
    )
  }

  const events = data.events.slice(0, 3)

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3 border-b border-border/40 flex items-center justify-between">
        <div className="text-gold font-semibold text-sm">{data.query}</div>
        <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">{events[0]?.sport}</div>
      </div>

      {/* Events */}
      {events.map((e, i) => (
        <div key={e.id} className={`px-5 py-3 ${i < events.length - 1 ? 'border-b border-border/30' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            {/* Home */}
            <div className="flex-1 text-right">
              <div className="text-sm font-medium text-ivory/85 leading-tight">{e.home_team}</div>
            </div>

            {/* Score + status */}
            <div className="flex flex-col items-center gap-0.5 min-w-[80px]">
              {scoreDisplay(e)}
              <div className={`text-[10px] font-mono uppercase ${statusClass(e.status)}`}>
                {isLive(e.status) ? `● ${e.status}` : (e.status || '')}
              </div>
            </div>

            {/* Away */}
            <div className="flex-1 text-left">
              <div className="text-sm font-medium text-ivory/85 leading-tight">{e.away_team}</div>
            </div>
          </div>

          <div className="text-center mt-1">
            <span className="text-[10px] text-ivory/30">{e.league} · {e.date}</span>
          </div>
        </div>
      ))}

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest">
        Live · TheSportsDB
      </div>
    </div>
  )
}
