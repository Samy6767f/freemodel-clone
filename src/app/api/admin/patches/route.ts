// GET /api/admin/patches — list all PendingPatch rows for admin review.
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { jsonOk } from '@/lib/validate'

export async function GET() {
  try {
    await requireAdminApi()

    const patches = await prisma.pendingPatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return jsonOk({ patches })
  } catch (e) {
    return errorResponse(e)
  }
}
