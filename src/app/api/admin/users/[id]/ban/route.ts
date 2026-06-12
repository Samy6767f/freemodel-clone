// POST /api/admin/users/[id]/ban — toggle is_banned.
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({ banned: z.boolean() })

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdminApi()
    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')
    let body
    try { body = schema.parse(await req.json()) } catch { return jsonError(400, 'Bad input') }

    await prisma.user.update({ where: { id }, data: { isBanned: body.banned } })
    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
