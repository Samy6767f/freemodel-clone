// DELETE /api/keys/[id] — revoke a key the user owns.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

export async function DELETE(_: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUserApi()
    const id = parseInt(params.id, 10)
    if (!Number.isFinite(id)) return jsonError(400, 'Bad id')

    const key = await prisma.apiKey.findUnique({ where: { id } })
    if (!key || key.userId !== user.id) return jsonError(404, 'Not found')

    if (!key.revokedAt) {
      await prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } })
    }
    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
