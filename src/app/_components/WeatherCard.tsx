'use client'

/** Compact, dependency-free SVG weather icons keyed to the `icon` field
 *  returned by the get_weather tool (tools.ts → wmoIconKey). */
function WeatherIcon({ icon, size = 40, isDay = true }: { icon: string; size?: number; isDay?: boolean }) {
  const s = size
  const sunColor = '#F5B942'
  const moonColor = '#C9CDD4'
  switch (icon) {
    case 'clear':
      return isDay ? (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="12" cy="12" r="5" fill={sunColor} />
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i * Math.PI) / 4
            const x1 = 12 + Math.cos(a) * 8, y1 = 12 + Math.sin(a) * 8
            const x2 = 12 + Math.cos(a) * 10.5, y2 = 12 + Math.sin(a) * 10.5
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={sunColor} strokeWidth="1.6" strokeLinecap="round" />
          })}
        </svg>
      ) : (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" fill={moonColor} />
        </svg>
      )
    case 'partly-cloudy':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="9" cy="9" r="4.2" fill={isDay ? sunColor : moonColor} />
          <ellipse cx="14" cy="15" rx="7" ry="4.5" fill="#C9CDD4" />
        </svg>
      )
    case 'fog':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          {[7, 11, 15, 19].map((y, i) => (
            <line key={i} x1={i % 2 ? 5 : 3} y1={y} x2={i % 2 ? 19 : 21} y2={y} stroke="#9AA0AC" strokeWidth="1.8" strokeLinecap="round" />
          ))}
        </svg>
      )
    case 'drizzle':
    case 'rain':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <ellipse cx="12" cy="9.5" rx="7.5" ry="4.5" fill="#C9CDD4" />
          {[8, 12, 16].map((x, i) => (
            <line key={i} x1={x} y1={15} x2={x - 1.5} y2={20} stroke="#5BA8E8" strokeWidth="1.8" strokeLinecap="round" />
          ))}
        </svg>
      )
    case 'snow':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <ellipse cx="12" cy="9.5" rx="7.5" ry="4.5" fill="#C9CDD4" />
          {[8, 12, 16].map((x, i) => (
            <circle key={i} cx={x} cy={18} r="1.4" fill="#E8EDF2" />
          ))}
        </svg>
      )
    case 'thunder':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <ellipse cx="12" cy="9" rx="7.5" ry="4.5" fill="#9AA0AC" />
          <path d="M13 12l-3 5h2.5l-1.5 4 4-6h-2.5l1-3z" fill="#F5B942" />
        </svg>
      )
    case 'cloudy':
    default:
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden>
          <ellipse cx="12" cy="13" rx="8" ry="5" fill="#C9CDD4" />
        </svg>
      )
  }
}

export type WeatherCardData = {
  ok: boolean
  location?: string
  country?: string
  temperature_c?: number
  feels_like_c?: number
  condition?: string
  icon?: string
  humidity_percent?: number
  wind_kph?: number
  precipitation_chance_percent?: number
  is_day?: boolean
  observed_at?: string
  daily?: Array<{
    date: string
    weekday: string
    icon: string
    condition: string
    high_c: number
    low_c: number
  }>
}

/** Google-style weather card: big current reading + condition strip + a
 *  scrollable row of daily highs/lows. Renders from the JSON the
 *  `get_weather` tool returns — see toolRunner.ts for how it's embedded
 *  into the assistant's reply as a fenced ```weather block. */
export default function WeatherCard({ data }: { data: WeatherCardData }) {
  if (!data?.ok) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Couldn't fetch live weather{data?.location ? ` for ${data.location}` : ''}.
      </div>
    )
  }

  const now = data.observed_at ? new Date(data.observed_at) : new Date()
  const dateLabel = now.toLocaleDateString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })
  const isDay = data.is_day !== false  // default to day if not specified
  const precipChance = data.precipitation_chance_percent

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      {/* Header: current conditions */}
      <div className="flex items-center justify-between gap-4 px-5 py-4 flex-wrap">
        <div className="flex items-center gap-3">
          <WeatherIcon icon={data.icon ?? 'cloudy'} size={52} isDay={isDay} />
          <div>
            <div className="flex items-baseline gap-1">
              <span className="display text-5xl text-ivory font-semibold tabular-nums">{data.temperature_c}°</span>
              <span className="text-ivory/50 text-base font-mono">C</span>
            </div>
            <div className="text-xs text-ivory/55 mt-0.5 capitalize">{data.condition}</div>
          </div>
        </div>

        <div className="text-right">
          <div className="text-gold font-semibold text-base">{data.location}{data.country ? `, ${data.country}` : ''}</div>
          <div className="text-xs text-ivory/50 mt-0.5">{dateLabel}</div>
          <div className="flex gap-3 mt-2 justify-end text-xs text-ivory/55">
            <span>Feels <span className="text-ivory/80">{data.feels_like_c}°C</span></span>
            <span>·</span>
            <span>Humidity <span className="text-ivory/80">{data.humidity_percent}%</span></span>
            <span>·</span>
            <span>Wind <span className="text-ivory/80">{data.wind_kph} km/h</span></span>
          </div>
          {precipChance != null && precipChance > 0 && (
            <div className="text-xs text-blue-400/80 mt-1">
              {precipChance}% chance of precipitation
            </div>
          )}
        </div>
      </div>

      {/* Daily forecast strip */}
      {data.daily && data.daily.length > 0 && (
        <div className="border-t border-border/40 grid grid-flow-col auto-cols-fr overflow-x-auto">
          {data.daily.map((d, i) => (
            <div key={d.date} className={`flex flex-col items-center gap-1.5 px-3 py-3 text-center ${i === 0 ? 'bg-gold/5' : ''}`}>
              <div className="text-xs font-medium text-ivory/80">{i === 0 ? 'Today' : d.weekday}</div>
              <WeatherIcon icon={d.icon} size={28} isDay />
              <div className="text-xs whitespace-nowrap leading-snug">
                <span className="text-ivory font-semibold">{d.high_c}°</span>{' '}
                <span className="text-ivory/40">{d.low_c}°</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest flex items-center justify-between">
        <span>Live · Open-Meteo</span>
        <span className="text-ivory/20">{isDay ? '☀︎ Day' : '☾ Night'}</span>
      </div>
    </div>
  )
}
