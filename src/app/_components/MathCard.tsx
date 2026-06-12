'use client'

export type MathCardData = {
  ok?: boolean
  expression?: string
  result?: number | string
  formatted?: string
  error?: string
}

function fmt(n: number | string): string {
  if (typeof n === 'string') return n
  if (!Number.isFinite(n)) return String(n)
  // Large integers (e.g. sum of 1..10000) — format with commas, no decimals
  if (Number.isInteger(n) && Math.abs(n) < 1e15) {
    return n.toLocaleString('en-US')
  }
  // Very large or very small — scientific
  if (Math.abs(n) >= 1e15 || (Math.abs(n) < 1e-4 && n !== 0)) {
    return n.toExponential(6)
  }
  // Default: up to 10 significant digits, strip trailing zeros
  const s = parseFloat(n.toPrecision(10)).toString()
  return s.includes('.') ? s : s
}

export default function MathCard({ data }: { data: MathCardData }) {
  if (!data?.expression && data?.result === undefined) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Calculation unavailable.
      </div>
    )
  }

  const resultStr = data.formatted ?? (data.result !== undefined ? fmt(data.result as number | string) : '—')
  const isError = typeof data.result === 'string' && data.result.startsWith('calc error')

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      {/* Expression */}
      {data.expression && (
        <div className="px-5 pt-4 pb-2 border-b border-border/40">
          <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest mb-1">Expression</div>
          <div className="font-mono text-sm text-ivory/70 break-all">{data.expression}</div>
        </div>
      )}

      {/* Result */}
      <div className="px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          {/* = symbol */}
          <span className="text-bronze/60 font-mono text-2xl select-none">=</span>
          <div
            className={`font-mono font-semibold break-all leading-tight ${
              isError
                ? 'text-red-400 text-sm'
                : resultStr.length > 16
                ? 'text-2xl text-ivory'
                : 'text-4xl text-ivory'
            }`}
          >
            {resultStr}
          </div>
        </div>

        {/* Copy hint */}
        {!isError && (
          <div className="text-[10px] text-ivory/25 font-mono ml-auto hidden sm:block">
            {typeof data.result === 'number' ? data.result : ''}
          </div>
        )}
      </div>

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest">
        Calculated · Exact
      </div>
    </div>
  )
}
