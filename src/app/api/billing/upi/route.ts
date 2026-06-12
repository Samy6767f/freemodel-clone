// POST /api/billing/upi/quote
// Returns the INR amount + UPI ID for the user to pay.
//
// POST /api/billing/upi/submit
// Body: { amountUsd: number, proofDataUrl: string }  (multipart-encoded would
//   be ideal but this is simpler for first cut.)
// Creates a pending billing_transactions row with proofUrl=data URL stored
// inline; admin approves via dashboard which credits the user.

import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { env } from '@/lib/env'
import { getInrRate } from '@/lib/fx'
import { jsonError, jsonOk } from '@/lib/validate'

const quoteSchema = z.object({ amountUsd: z.number().min(1).max(10_000) })
const submitSchema = z.object({
  amountUsd: z.number().min(1).max(10_000),
  // Data URL of the screenshot. Cap at ~2.5 MB to stay safely under Vercel's
  // 4.5 MB serverless body limit (Hobby + Pro plans). For larger uploads,
  // swap this for direct-to-S3/R2/Blob uploads.
  proofDataUrl: z.string().startsWith('data:image/').max(3_400_000),
  note: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  try {
  const user = await requireUserApi()
  const url = new URL(req.url)

  // Multiplexed route — we expose a single endpoint and split on query param.
  const action = url.searchParams.get('action') ?? 'quote'

  if (action === 'quote') {
    const body = quoteSchema.parse(await req.json())
    const rate = await getInrRate()
    const inr = Math.round(body.amountUsd * rate)
    return jsonOk({
      upiId: env.upiId,
      amountInr: inr,
      amountUsd: body.amountUsd,
      rate,
    })
  }

  if (action === 'submit') {
    const body = submitSchema.parse(await req.json())

    await prisma.billingTransaction.create({
      data: {
        userId: user.id,
        kind: 'upi',
        status: 'pending',
        amountCents: Math.round(body.amountUsd * 100),
        proofUrl: body.proofDataUrl, // stored inline; replace with object storage in prod
        note: body.note ?? null,
      },
    })

    return jsonOk({
      ok: true,
      message: 'Submitted. Admin will review and credit shortly.',
    })
  }

  return jsonError(400, 'Unknown action.')
  } catch (e) {
    return errorResponse(e)
  }
}
