import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'

/** GET /api/playground/conversations/[id]
 *  Returns the full message history for one conversation so the playground
 *  can populate its chat thread when the user clicks a sidebar entry. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUserApi()
    const conv = await prisma.conversation.findUnique({
      where: { id: params.id },
      include: { messages: { orderBy: { createdAt: 'asc' }, take: 200 } },
    })
    if (!conv || conv.userId !== user.id) {
      return Response.json({ error: { message: 'Not found' } }, { status: 404 })
    }
    return Response.json({
      id: conv.id,
      title: conv.title ?? 'New conversation',
      messages: conv.messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    })
  } catch (e) { return errorResponse(e) }
}

/** DELETE /api/playground/conversations/[id] */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUserApi()
    const conv = await prisma.conversation.findUnique({ where: { id: params.id } })
    if (!conv || conv.userId !== user.id) {
      return Response.json({ error: { message: 'Not found' } }, { status: 404 })
    }
    await prisma.conversation.delete({ where: { id: params.id } })
    return Response.json({ ok: true })
  } catch (e) { return errorResponse(e) }
}
