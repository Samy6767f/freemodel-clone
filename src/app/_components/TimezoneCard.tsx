'use client'

export type SingleZone = {
  ok: boolean
  location?: string
  timezone?: string
  datetime?: string
  utc_offset?: string
  abbreviation?: string
  error?: string
}

export type TimezoneCardData = SingleZone & {
  multi?: boolean
  zones?: SingleZone[]
}

function ZoneRow({ zone }: { zone: SingleZone }) {
  const dt = new Date(zone.datetime ?? '')
  const timeStr = isNaN(dt.getTime()) ? '—' : dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
  const dateStr = isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const city = zone.location ?? zone.timezone?.split('/').pop()?.replace(/_/g, ' ') ?? 'Unknown'

  return (
    <div className="px-5 py-4 flex items-center justify-between gap-4 flex-wrap border-b border-border/40 last:border-b-0">
      <div>
        <div className="text-gold font-semibold capitalize">{city}</div>
        <div className="text-xs text-ivory/40 font-mono mt-0.5">{zone.timezone} · UTC{zone.utc_offset}</div>
      </div>
      <div className="text-right">
        <div className="text-2xl font-semibold text-ivory font-mono tabular-nums">{timeStr}</div>
        <div className="text-xs text-ivory/45 mt-0.5">{dateStr}</div>
      </div>
    </div>
  )
}

export default function TimezoneCard({ data }: { data: TimezoneCardData }) {
  if (!data?.ok) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Couldn't fetch timezone{data?.location ? ` for ${data.location}` : ''}.
      </div>
    )
  }

  // Multi-city mode
  if (data.multi && data.zones && data.zones.length > 0) {
    return (
      <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
        {data.zones.map((zone, i) => (
          <ZoneRow key={zone.timezone ?? i} zone={zone} />
        ))}
        <div className="px-5 py-2 text-[10px] text-ivory/35 font-mono uppercase tracking-widest">
          Live · World Time
        </div>
      </div>
    )
  }

  // Single-city mode (backwards compat)
  if (!data.datetime) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Couldn't fetch timezone{data?.location ? ` for ${data.location}` : ''}.
      </div>
    )
  }

  const dt = new Date(data.datetime)
  const timeStr = dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
  const dateStr = dt.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  const city = data.location ?? data.timezone?.split('/').pop()?.replace(/_/g, ' ') ?? 'Unknown'

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      <div className="px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="text-gold font-semibold capitalize">{city}</div>
          <div className="text-xs text-ivory/45 font-mono">{data.timezone}</div>
        </div>
        <div className="text-right">
          <div className="text-3xl font-semibold text-ivory font-mono tabular-nums">{timeStr}</div>
          <div className="text-xs text-ivory/45 mt-0.5">{dateStr}</div>
        </div>
      </div>

      <div className="border-t border-border/40 grid grid-cols-2 divide-x divide-border/40">
        <div className="px-5 py-2.5 text-center">
          <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">UTC Offset</div>
          <div className="text-sm text-ivory/70 font-mono">{data.utc_offset}</div>
        </div>
        <div className="px-5 py-2.5 text-center">
          <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">Abbreviation</div>
          <div className="text-sm text-ivory/70 font-mono">{data.abbreviation}</div>
        </div>
      </div>

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest">
        Live · World Time
      </div>
    </div>
  )
}
