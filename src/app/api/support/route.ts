// POST /api/support — user submits a contact message.
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({ body: z.string().min(5).max(4000) })

export async function POST(req: NextRequest) {
  try {
    const user = await requireUserApi()
    let body
    try { body = schema.parse(await req.json()) } catch { return jsonError(400, 'Message too short.') }

    await prisma.supportMessage.create({
      data: { userId: user.id, email: user.email, body: body.body },
    })
    return jsonOk({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
