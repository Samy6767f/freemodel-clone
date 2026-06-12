// POST /api/billing/crypto/invoice
// Body: { amountUsd: number, payCurrency: "BTC" | "TRX" | ... }
// Creates a NOWPayments invoice and records a pending BillingTransaction.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import {
  createInvoice, formatPayAmount, PAY_CURRENCY_MAP,
} from '@/lib/nowpayments'
import { features } from '@/lib/env'
import { getBaseUrl } from '@/lib/url'
import { jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({
  amountUsd: z.number().min(1).max(10_000),
  payCurrency: z.enum([
    'BTC', 'TRX', 'SOL', 'BNB',
    'USDT_TRC20', 'USDT_BEP20', 'USDT_ERC20',
  ]),
})

export async function POST(req: NextRequest) {
  try {
  if (!features.crypto) return jsonError(503, 'Crypto payments are not configured.')

  const user = await requireUserApi()

  let body: z.infer<typeof schema>
  try {
    body = schema.parse(await req.json())
  } catch (e: any) {
    return jsonError(400, e?.errors?.[0]?.message ?? 'Invalid request.')
  }

  const np = PAY_CURRENCY_MAP[body.payCurrency]
  if (!np) return jsonError(400, 'Unsupported pay currency.')

  const orderId = `fm-${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  let invoice
  try {
    invoice = await createInvoice({
      orderId,
      amountUsd: body.amountUsd,
      payCurrency: np,
      description: `Achilles top-up $${body.amountUsd}`,
      baseUrl: getBaseUrl(),
    })
  } catch (e: any) {
    return jsonError(502, e?.message ?? 'Could not create invoice.')
  }

  // Persist a pending transaction. The IPN webhook will flip status → completed.
  await prisma.billingTransaction.create({
    data: {
      userId: user.id,
      kind: 'crypto',
      status: 'pending',
      amountCents: Math.round(body.amountUsd * 100),
      externalId: invoice.paymentId,
      payCurrency: invoice.payCurrency,
      payAmount: String(invoice.payAmount),
      note: `${invoice.payCurrency} invoice (order ${invoice.orderId})`,
    },
  })

  return jsonOk({
    ok: true,
    orderId: invoice.orderId,
    payAddress: invoice.payAddress,
    payAmount: invoice.payAmount,
    payAmountDisplay: formatPayAmount(invoice.payAmount, invoice.payCurrency),
    payCurrency: invoice.payCurrency,
    invoiceUrl: invoice.invoiceUrl ?? null,
    expiresAt: Date.now() + 60 * 60 * 1000,
  })
  } catch (e) {
    return errorResponse(e)
  }
}
