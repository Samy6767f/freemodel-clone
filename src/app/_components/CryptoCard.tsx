'use client'

export type CryptoCardData = {
  ok: boolean
  coin?: string
  symbol?: string
  currency?: string
  price?: number
  change_24h?: number
  market_cap?: number
  volume_24h?: number
  error?: string
}

function fmt(n: number, compact = false, currency?: string): string {
  if (compact) {
    if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T'
    if (n >= 1e9)  return (n / 1e9).toFixed(2) + 'B'
    if (n >= 1e6)  return (n / 1e6).toFixed(2) + 'M'
    if (n >= 1e3)  return (n / 1e3).toFixed(2) + 'K'
  }
  // For INR and other non-USD high-value currencies, use locale formatting
  if (n >= 1e5 && ['INR', 'JPY', 'KRW', 'IDR', 'VND', 'PKR', 'BDT'].includes(currency ?? '')) {
    return n.toLocaleString('en-IN', { maximumFractionDigits: 0 })
  }
  if (n >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  // Small prices (like SHIB)
  return n.toLocaleString('en-US', { minimumSignificantDigits: 4, maximumSignificantDigits: 6 })
}

const COIN_SYMBOLS: Record<string, string> = {
  BTC: '₿', ETH: 'Ξ', SOL: '◎', ADA: '₳', XRP: '✕', DOGE: 'Ð', LTC: 'Ł',
  BNB: 'BNB', DOT: '●', LINK: '⬡', AVAX: '▲', MATIC: '⬡',
}

const COIN_COLORS: Record<string, string> = {
  BTC: '#F7931A', ETH: '#627EEA', SOL: '#9945FF', ADA: '#0033AD',
  XRP: '#00AAE4', DOGE: '#C2A633', BNB: '#F3BA2F', DOT: '#E6007A',
  LTC: '#BFBBBB', AVAX: '#E84142', MATIC: '#8247E5',
}

export default function CryptoCard({ data }: { data: CryptoCardData }) {
  if (!data?.ok || !data.coin) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        Couldn't fetch crypto price{data?.coin ? ` for ${data.coin}` : ''}.
      </div>
    )
  }

  const up = (data.change_24h ?? 0) >= 0
  const curSym = data.currency === 'USD' ? '$'
    : data.currency === 'EUR' ? '€'
    : data.currency === 'INR' ? '₹'
    : data.currency === 'GBP' ? '£'
    : data.currency === 'JPY' ? '¥'
    : data.currency ?? ''
  const coinSym = COIN_SYMBOLS[data.symbol ?? ''] ?? ''
  const coinColor = COIN_COLORS[data.symbol ?? ''] ?? '#C9A84C'

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        {/* Coin identity */}
        <div className="flex items-center gap-3">
          {/* Coin icon badge */}
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center text-xl font-bold flex-shrink-0"
            style={{ background: `${coinColor}22`, border: `1.5px solid ${coinColor}44`, color: coinColor }}
          >
            {coinSym || (data.symbol ?? '?').slice(0, 2)}
          </div>
          <div>
            <div className="text-gold font-semibold leading-tight">{data.coin}</div>
            <div className="text-xs text-ivory/40 font-mono mt-0.5">{data.symbol}</div>
          </div>
        </div>

        {/* Price + change */}
        <div className="text-right">
          <div className="text-3xl font-semibold text-ivory tabular-nums">
            {curSym}{fmt(data.price ?? 0, false, data.currency)}
          </div>
          <div className={`text-sm font-semibold mt-1 flex items-center justify-end gap-1 ${up ? 'text-emerald-400' : 'text-red-400'}`}>
            <span>{up ? '▲' : '▼'}</span>
            <span>{Math.abs(data.change_24h ?? 0).toFixed(2)}%</span>
            <span className="text-ivory/30 font-normal text-xs">24h</span>
          </div>
        </div>
      </div>

      {(data.market_cap || data.volume_24h) && (
        <div className="border-t border-border/40 grid grid-cols-2 divide-x divide-border/40">
          {data.market_cap && (
            <div className="px-5 py-2.5 text-center">
              <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">Market Cap</div>
              <div className="text-sm text-ivory/70 font-mono">{curSym}{fmt(data.market_cap, true, data.currency)}</div>
            </div>
          )}
          {data.volume_24h && (
            <div className="px-5 py-2.5 text-center">
              <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">Volume 24h</div>
              <div className="text-sm text-ivory/70 font-mono">{curSym}{fmt(data.volume_24h, true, data.currency)}</div>
            </div>
          )}
        </div>
      )}

      <div className="px-5 py-2 text-[10px] text-ivory/35 border-t border-border/40 font-mono uppercase tracking-widest flex items-center justify-between">
        <span>Live · CoinGecko</span>
        <span className="text-ivory/20">{data.currency}</span>
      </div>
    </div>
  )
}
