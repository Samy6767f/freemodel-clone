'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'

type Method = 'crypto' | 'upi'
type CryptoChoice = 'BTC' | 'TRX' | 'SOL' | 'BNB' | 'USDT_TRC20' | 'USDT_BEP20' | 'USDT_ERC20'

const COINS: { id: CryptoChoice; label: string; sub: string; emoji: string }[] = [
  { id: 'BTC',        label: 'Bitcoin',      sub: 'on-chain · 30-60 min', emoji: '₿' },
  { id: 'TRX',        label: 'TRON',         sub: 'fast · ~1 min',        emoji: '🌀' },
  { id: 'SOL',        label: 'Solana',       sub: 'fast · ~1 min',        emoji: '🪙' },
  { id: 'BNB',        label: 'BNB',          sub: 'BSC chain · ~1 min',   emoji: '🔶' },
  { id: 'USDT_TRC20', label: 'USDT (TRC20)', sub: 'TRON · stable · low fee', emoji: '💎' },
  { id: 'USDT_BEP20', label: 'USDT (BEP20)', sub: 'BSC · stable',         emoji: '💎' },
  { id: 'USDT_ERC20', label: 'USDT (ERC20)', sub: 'Ethereum · stable',    emoji: '💎' },
]

export default function BillingClient({
  cryptoEnabled,
  amountUsd,
}: {
  cryptoEnabled: boolean
  amountUsd: number
}) {
  const [method, setMethod] = useState<Method>(cryptoEnabled ? 'crypto' : 'upi')

  return (
    <div className="card">
      {/* Method tabs */}
      <div className="flex gap-2 mb-5">
        {cryptoEnabled && (
          <Tab active={method === 'crypto'} onClick={() => setMethod('crypto')}>
            🪙 Crypto
          </Tab>
        )}
        <Tab active={method === 'upi'} onClick={() => setMethod('upi')}>
          🏦 UPI (INR)
        </Tab>
      </div>

      {method === 'crypto' ? (
        <CryptoFlow amount={amountUsd} />
      ) : (
        <UpiFlow amount={amountUsd} />
      )}
    </div>
  )
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 rounded-md text-sm transition ${
        active
          ? 'bg-gradient-to-b from-bronze/15 to-bronze/5 text-gold border border-bronze/40'
          : 'text-ivory/55 hover:text-ivory border border-transparent hover:border-border'
      }`}>
      {children}
    </button>
  )
}

// ─────────────────────── Crypto wizard ───────────────────────

function CryptoFlow({ amount }: { amount: number }) {
  const [mins, setMins] = useState<Record<string, number>>({})
  const [minsLoading, setMinsLoading] = useState(true)
  const [picked, setPicked] = useState<CryptoChoice | null>(null)
  const [busy, setBusy] = useState(false)
  const [invoice, setInvoice] = useState<any>(null)
  const [err, setErr] = useState<string | null>(null)

  // Bulk-fetch per-currency minimums once.
  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const r = await fetch('/api/billing/crypto/min-amounts', { cache: 'no-store' })
        const j = await r.json()
        if (!cancel && r.ok) setMins(j.mins ?? {})
      } catch { /* ignore */ } finally {
        if (!cancel) setMinsLoading(false)
      }
    })()
    return () => { cancel = true }
  }, [])

  // Auto-pick the cheapest viable coin once mins arrive.
  useEffect(() => {
    if (picked || minsLoading || Object.keys(mins).length === 0) return
    const viable = COINS.filter((c) => (mins[c.id] ?? 999) <= amount)
    // Prefer TRX (low fee + fast) then BTC then SOL.
    const preferenceOrder: CryptoChoice[] = ['TRX', 'BTC', 'SOL', 'BNB', 'USDT_TRC20', 'USDT_BEP20', 'USDT_ERC20']
    for (const pref of preferenceOrder) {
      if (viable.find((v) => v.id === pref)) { setPicked(pref); return }
    }
    // Nothing viable → leave unpicked so user sees the problem.
  }, [mins, amount, picked, minsLoading])

  async function create() {
    if (!picked) return
    setBusy(true); setErr(null); setInvoice(null)
    try {
      const r = await fetch('/api/billing/crypto/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountUsd: amount, payCurrency: picked }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setInvoice(j)
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  const noneViable = !minsLoading && !COINS.some((c) => (mins[c.id] ?? 999) <= amount)

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <span className="eyebrow">choose a coin</span>
        {!minsLoading && (
          <span className="text-[10px] font-mono text-ivory/40">
            minimums pulled live from NOWPayments
          </span>
        )}
      </div>

      <div className="grid sm:grid-cols-2 gap-2">
        {COINS.map((c) => {
          const min = mins[c.id]
          const ok = !minsLoading && min != null && min <= amount
          const selected = picked === c.id
          return (
            <button
              key={c.id}
              type="button"
              disabled={!ok}
              onClick={() => ok && setPicked(c.id)}
              className={`text-left p-3 rounded-lg border transition ${
                selected
                  ? 'border-gold/60 bg-gradient-to-br from-gold/10 to-transparent shadow-glowGold'
                  : ok
                    ? 'border-border bg-bg/40 hover:border-bronze/40'
                    : 'border-border/40 bg-bg/20 opacity-40 cursor-not-allowed'
              }`}>
              <div className="flex items-center gap-3">
                <div className="text-xl">{c.emoji}</div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-ivory text-sm">{c.label}</div>
                  <div className="text-[10px] font-mono text-ivory/40">{c.sub}</div>
                </div>
                <div className="text-right">
                  {minsLoading ? (
                    <span className="text-[10px] font-mono text-ivory/30">…</span>
                  ) : ok ? (
                    selected
                      ? <span className="text-[10px] font-mono text-gold">SELECTED</span>
                      : <span className="text-[10px] font-mono text-success">min ${min}</span>
                  ) : (
                    <span className="text-[10px] font-mono text-danger/70">min ${min}</span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {noneViable && (
        <div className="card border-danger/30 bg-danger/5">
          <div className="text-sm text-danger font-medium">No crypto works for ${amount}.</div>
          <div className="text-xs text-ivory/55 mt-1">
            Every coin&apos;s network minimum is above ${amount} right now. Go back to{' '}
            <Link href="/plans" className="text-gold hover:underline">plans</Link>{' '}
            and pick a larger tier, or use UPI.
          </div>
        </div>
      )}

      <button
        disabled={!picked || busy || noneViable}
        onClick={create}
        className="btn btn-primary w-full py-3">
        {busy
          ? 'Generating invoice…'
          : picked
            ? `Generate invoice — $${amount} in ${COINS.find((c) => c.id === picked)?.label}`
            : 'Pick a coin to continue'}
      </button>

      {err && <p className="text-sm text-danger">{err}</p>}

      {invoice && <InvoiceCard invoice={invoice} amount={amount} />}
    </div>
  )
}

function InvoiceCard({ invoice, amount }: { invoice: any; amount: number }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(invoice.payAddress)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div className="card card-glow space-y-3">
      <div className="eyebrow">send exactly</div>
      <div className="display text-3xl text-gold">{invoice.payAmountDisplay}</div>
      <div className="eyebrow pt-2">to address</div>
      <code className="block font-mono text-xs sm:text-sm break-all p-3 bg-bg/60 rounded border border-bronze/30">
        {invoice.payAddress}
      </code>
      <div className="flex items-center gap-3 pt-1">
        <button onClick={copy} className="btn btn-secondary text-sm">
          {copied ? '✓ copied' : 'Copy address'}
        </button>
        <span className="text-[11px] font-mono text-ivory/40">
          invoice valid 60 min · ${amount} credit posts after confirmation
        </span>
      </div>
    </div>
  )
}

// ─────────────────────── UPI flow ───────────────────────

function UpiFlow({ amount }: { amount: number }) {
  const [quote, setQuote] = useState<any>(null)
  const [proofFile, setProofFile] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function getQuote() {
    setBusy(true); setErr(null); setInfo(null)
    try {
      const r = await fetch('/api/billing/upi?action=quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountUsd: amount }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setQuote(j)
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  async function submitProof() {
    if (!proofFile) { setErr('Attach your payment screenshot.'); return }
    setBusy(true); setErr(null); setInfo(null)
    try {
      const dataUrl = await fileToDataUrl(proofFile)
      const r = await fetch('/api/billing/upi?action=submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountUsd: amount, proofDataUrl: dataUrl, note }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setInfo(j.message)
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3">
      {!quote && (
        <button onClick={getQuote} disabled={busy} className="btn btn-primary w-full py-3">
          {busy ? '…' : 'Show UPI details for $' + amount}
        </button>
      )}
      {err && <p className="text-sm text-danger">{err}</p>}
      {quote && (
        <div className="card card-glow space-y-2">
          <div className="eyebrow">send</div>
          <div className="display text-3xl text-gold">₹{quote.amountInr}</div>
          <div className="eyebrow pt-2">to UPI</div>
          <code className="block font-mono text-lg p-3 bg-bg/60 rounded border border-bronze/30">
            {quote.upiId}
          </code>
          <p className="text-[11px] font-mono text-ivory/40">
            rate: 1 USD ≈ ₹{quote.rate.toFixed(2)} · manual review · usually a few hours
          </p>

          <div className="space-y-2 pt-4 border-t border-border/60">
            <label className="eyebrow block">payment screenshot</label>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
              className="text-sm text-ivory/70 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-bronze/20 file:text-gold file:text-xs file:font-medium"
            />
            <input
              className="input"
              placeholder="UTR / transaction id (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button disabled={busy || !proofFile} onClick={submitProof} className="btn btn-primary w-full">
              Submit for review
            </button>
            {info && <p className="text-sm text-success">{info}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = reject
    r.readAsDataURL(file)
  })
}
