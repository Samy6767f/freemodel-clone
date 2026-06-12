import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'

/** GET /api/playground/conversations
 *  Returns the user's recent conversation threads for the sidebar. */
export async function GET(_req: NextRequest) {
  try {
    const user = await requireUserApi()
    // Filter out empty conversations (no messages OR no assistant reply yet).
    // Also opportunistically delete conversations older than 1h with zero
    // messages — they were started but never sent.
    const rows = await prisma.conversation.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: 'desc' },
      take: 120,
      select: {
        id: true, title: true, createdAt: true, updatedAt: true,
        _count: { select: { messages: true } },
      },
    })
    const nonEmpty = rows.filter((r) => r._count.messages > 0)
    const staleEmpty = rows.filter((r) =>
      r._count.messages === 0 && (Date.now() - new Date(r.createdAt).getTime()) > 60 * 60 * 1000,
    )
    if (staleEmpty.length > 0) {
      prisma.conversation.deleteMany({ where: { id: { in: staleEmpty.map((r) => r.id) } } }).catch(() => {})
    }
    return Response.json({
      conversations: nonEmpty.slice(0, 60).map((r) => ({
        id: r.id,
        title: r.title ?? 'New conversation',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    })
  } catch (e) { return errorResponse(e) }
}
