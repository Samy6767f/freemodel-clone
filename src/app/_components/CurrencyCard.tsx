'use client'

export type CurrencyCardData = {
  ok: boolean
  amount?: number
  from?: string
  to?: string
  rate?: number
  result?: number
  error?: string
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$', EUR: '€', GBP: '£', JPY: '¥', INR: '₹', CNY: '¥', KRW: '₩',
  AUD: 'A$', CAD: 'C$', CHF: 'Fr', BRL: 'R$', MXN: 'Mex$', SGD: 'S$',
  AED: 'د.إ', SAR: '﷼', THB: '฿', NOK: 'kr', SEK: 'kr', DKK: 'kr',
  HKD: 'HK$', MYR: 'RM', IDR: 'Rp', PHP: '₱', TRY: '₺', ZAR: 'R',
}

function sym(code?: string) {
  return code ? (CURRENCY_SYMBOLS[code] ?? code) : ''
}

function fmt(n: number, code?: string): string {
  const decimals = ['JPY', 'KRW', 'IDR', 'VND'].includes(code ?? '') ? 0 : 2
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

export default function CurrencyCard({ data }: { data: CurrencyCardData }) {
  if (!data?.ok || !data.from || !data.to) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Couldn't fetch exchange rate{data?.from && data?.to ? ` for ${data.from} → ${data.to}` : ''}.
      </div>
    )
  }

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        {/* FROM */}
        <div className="text-center min-w-[80px]">
          <div className="text-xs text-ivory/45 font-mono uppercase tracking-widest mb-1">{data.from}</div>
          <div className="text-2xl font-semibold text-ivory">
            {sym(data.from)}{fmt(data.amount ?? 1, data.from)}
          </div>
        </div>

        {/* Arrow + Rate */}
        <div className="flex-1 flex flex-col items-center gap-1">
          <div className="flex items-center gap-2 text-bronze/70">
            <div className="h-px flex-1 bg-border/60" />
            <span className="text-lg">→</span>
            <div className="h-px flex-1 bg-border/60" />
          </div>
          <div className="text-[10px] text-ivory/35 font-mono">
            1 {data.from} = {fmt(data.rate ?? 0, data.to)} {data.to}
          </div>
        </div>

        {/* TO */}
        <div className="text-center min-w-[80px]">
          <div className="text-xs text-ivory/45 font-mono uppercase tracking-widest mb-1">{data.to}</div>
          <div className="text-2xl font-semibold text-gold">
            {sym(data.to)}{fmt(data.result ?? 0, data.to)}
          </div>
        </div>
      </div>

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest">
        Live · Frankfurter.dev
      </div>
    </div>
  )
}
