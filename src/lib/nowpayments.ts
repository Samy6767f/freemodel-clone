// NOWPayments client. Ported one-to-one from the zip's
// bot/nowpayments_payment.py so the wire protocol matches exactly.
//
// Flow:
//   1. POST /v1/payment with our x-api-key  → returns invoice (pay_address + pay_amount)
//   2. User pays in their wallet
//   3. NOWPayments POSTs IPN to /api/billing/crypto/webhook with X-NOWPAYMENTS-SIG
//   4. We verify HMAC-SHA512(raw_body, IPN_SECRET) and credit the user on
//      payment_status == "finished"

import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, features } from './env'

const API_BASE = 'https://api.nowpayments.io/v1'

export type CreateInvoiceArgs = {
  /** Internal order id we generate and pass through; webhook echoes it back. */
  orderId: string
  /** USD amount (e.g. 25.00). NOWPayments will quote pay_amount in pay_currency. */
  amountUsd: number
  /** Pay currency code: btc / trx / sol / bnbbsc / usdttrc20 / usdtbep20 / usdterc20. */
  payCurrency: string
  description: string
  /** Base URL for our app (e.g. https://achillesai.vercel.app) — used to build
   *  the IPN callback URL + success/cancel redirects. If omitted, falls back to
   *  env.appUrl. Caller should pass getBaseUrl() so we don't accidentally bake
   *  `localhost` into a production invoice. */
  baseUrl?: string
}

export type Invoice = {
  paymentId: string
  orderId: string
  payAddress: string
  payAmount: number
  payCurrency: string
  priceAmount: number
  priceCurrency: string
  /** Anthropic invoice URL if NOWPayments returned one (Premium accounts). */
  invoiceUrl?: string
}

export async function createInvoice(args: CreateInvoiceArgs): Promise<Invoice> {
  if (!features.crypto) {
    throw new Error('NOWPayments not configured (NOWPAYMENTS_API_KEY / NOWPAYMENTS_IPN_SECRET).')
  }

  // Prefer the caller-provided base URL (which can come from request headers,
  // via getBaseUrl()) so the IPN callback is never baked as localhost when
  // APP_URL hasn't been set in Vercel.
  const base = (args.baseUrl ?? env.appUrl ?? 'http://localhost:3000').replace(/\/$/, '')
  const ipnUrl = `${base}/api/billing/crypto/webhook`

  const payload = {
    price_amount: args.amountUsd,
    price_currency: 'USD',
    pay_currency: args.payCurrency,
    order_id: args.orderId,
    order_description: args.description,
    ipn_callback_url: ipnUrl,
    success_url: `${base}/dashboard/billing?status=success`,
    cancel_url:  `${base}/dashboard/billing?status=cancel`,
  }

  const resp = await fetch(`${API_BASE}/payment`, {
    method: 'POST',
    headers: {
      'x-api-key': env.nowPaymentsApiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  const json: any = await resp.json().catch(() => ({}))

  if (!resp.ok || json?.status === false || !json?.payment_id) {
    const msg = json?.message ?? `NOWPayments error: HTTP ${resp.status}`
    throw new Error(msg)
  }

  return {
    paymentId: String(json.payment_id),
    orderId: json.order_id ?? args.orderId,
    payAddress: json.pay_address,
    payAmount: Number(json.pay_amount),
    payCurrency: String(json.pay_currency ?? args.payCurrency).toUpperCase(),
    priceAmount: Number(json.price_amount),
    priceCurrency: String(json.price_currency ?? 'USD'),
    invoiceUrl: json.invoice_url ?? undefined,
  }
}

/** Verify the IPN signature exactly as the Python module does:
 *  HMAC-SHA512(raw_body, IPN_SECRET) → hex → constant-time compare. */
export function verifyIpnSignature(rawBody: string, signatureHeader: string): boolean {
  if (!env.nowPaymentsIpnSecret || !signatureHeader) return false
  try {
    const expected = createHmac('sha512', env.nowPaymentsIpnSecret).update(rawBody).digest('hex')
    const a = Buffer.from(expected, 'hex')
    const b = Buffer.from(signatureHeader, 'hex')
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** Pretty-format a pay_amount for display. Mirrors the zip's helper. */
export function formatPayAmount(amount: number, currency: string): string {
  const c = currency.toUpperCase()
  if (c.startsWith('USDT')) {
    const net = c.includes('TRC20') ? 'TRC20' : c.includes('BEP20') ? 'BEP20' : 'ERC20'
    return `${amount.toFixed(2)} USDT (${net})`
  }
  if (c === 'BTC' || c === 'WBTC') return `${stripZeros(amount.toFixed(8))} BTC`
  if (c === 'TRX') return `${amount.toFixed(2)} TRX`
  if (c === 'SOL') return `${stripZeros(amount.toFixed(4))} SOL`
  if (c === 'BNB' || c === 'BNBBSC') return `${stripZeros(amount.toFixed(6))} BNB`
  return `${stripZeros(amount.toFixed(8))} ${c}`
}

function stripZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s
}

/** Map UI currency code → NOWPayments pay_currency code. */
export const PAY_CURRENCY_MAP: Record<string, string> = {
  BTC: 'btc',
  TRX: 'trx',
  SOL: 'sol',
  BNB: 'bnbbsc',
  USDT_TRC20: 'usdttrc20',
  USDT_BEP20: 'usdtbep20',
  USDT_ERC20: 'usdterc20',
}

/** Query NOWPayments for the minimum USD amount that clears the per-currency
 *  network minimum. Cached briefly in-process so we don't hammer them. */
const MIN_CACHE = new Map<string, { minUsd: number; until: number }>()

export async function getMinUsdForCurrency(payCurrency: string): Promise<number> {
  if (!features.crypto) return 10
  const cached = MIN_CACHE.get(payCurrency)
  if (cached && cached.until > Date.now()) return cached.minUsd

  try {
    const r = await fetch(
      `${API_BASE}/min-amount?currency_from=usd&currency_to=${encodeURIComponent(payCurrency)}`,
      { headers: { 'x-api-key': env.nowPaymentsApiKey } },
    )
    const j: any = await r.json().catch(() => ({}))
    // NOWPayments returns { min_amount: number } in USD when currency_from=usd.
    const raw = Number(j?.min_amount ?? 0)
    if (!Number.isFinite(raw) || raw <= 0) {
      MIN_CACHE.set(payCurrency, { minUsd: 10, until: Date.now() + 5 * 60_000 })
      return 10
    }
    // Add a small buffer (5%) so the network fee deduction doesn't drop us
    // back under the per-coin minimum. NOWPayments' raw min already includes
    // most of their fee, we just want a tiny cushion against rate movement.
    const padded = Math.ceil(raw * 1.05)
    MIN_CACHE.set(payCurrency, { minUsd: padded, until: Date.now() + 5 * 60_000 })
    return padded
  } catch {
    return 10
  }
}
