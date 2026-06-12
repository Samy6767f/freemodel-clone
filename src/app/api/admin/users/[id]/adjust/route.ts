// POST /api/admin/users/[id]/adjust — admin manually credits/debits a user.
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({
  amountCents: z.number().int().min(-1_000_000).max(1_000_000),
  note: z.string().max(500).optional(),
})

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()
    const userId = parseInt(params.id, 10)
    if (!Number.isFinite(userId)) return jsonError(400, 'Bad id')

    let body
    try { body = schema.parse(await req.json()) } catch { return jsonError(400, 'Bad input') }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { balanceCents: { increment: body.amountCents } },
      }),
      prisma.billingTransaction.create({
        data: {
          userId,
          kind: 'admin_adjust',
          status: 'completed',
          amountCents: body.amountCents,
          note: body.note ?? 'Admin adjustment',
          completedAt: new Date(),
        },
      }),
    ])

    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
