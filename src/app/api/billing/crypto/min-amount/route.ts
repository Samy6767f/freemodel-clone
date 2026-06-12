// GET /api/billing/crypto/min-amount?currency=USDT_TRC20
// Returns the minimum USD a user must top up so the per-network minimum on
// the chosen pay currency clears (with our 5% safety buffer).

import { NextRequest } from 'next/server'
import { features } from '@/lib/env'
import { getMinUsdForCurrency, PAY_CURRENCY_MAP } from '@/lib/nowpayments'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { jsonError } from '@/lib/validate'

export async function GET(req: NextRequest) {
  try {
    await requireUserApi()
    if (!features.crypto) return jsonError(503, 'Crypto not configured.')

    const cur = req.nextUrl.searchParams.get('currency') ?? ''
    const np = PAY_CURRENCY_MAP[cur]
    if (!np) return jsonError(400, 'Unsupported currency.')

    const minUsd = await getMinUsdForCurrency(np)
    return Response.json({ currency: cur, minUsd })
  } catch (e) {
    return errorResponse(e)
  }
}
