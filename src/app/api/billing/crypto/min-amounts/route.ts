// GET /api/billing/crypto/min-amounts
// Returns per-currency minimum USD for ALL supported currencies in one shot.
// Used by the billing wizard to disable coins that can't satisfy the user's
// plan-selected amount, and to highlight the cheapest viable option.

import { features } from '@/lib/env'
import { getMinUsdForCurrency, PAY_CURRENCY_MAP } from '@/lib/nowpayments'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { jsonError } from '@/lib/validate'

export async function GET() {
  try {
    await requireUserApi()
    if (!features.crypto) return jsonError(503, 'Crypto not configured.')

    const codes = Object.keys(PAY_CURRENCY_MAP)
    const results = await Promise.all(
      codes.map(async (code) => {
        const min = await getMinUsdForCurrency(PAY_CURRENCY_MAP[code]).catch(() => 999)
        return [code, min] as const
      }),
    )
    const out: Record<string, number> = {}
    for (const [k, v] of results) out[k] = v
    return Response.json({ mins: out })
  } catch (e) {
    return errorResponse(e)
  }
}
