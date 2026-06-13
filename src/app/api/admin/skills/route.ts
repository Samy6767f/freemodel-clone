import { requireAdminApi, errorResponse } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { jsonOk } from '@/lib/validate'
import { NextRequest } from 'next/server'

// GET /api/admin/skills — list all skills ordered by doormanScore desc
export async function GET() {
  try {
    await requireAdminApi()
    const skills = await prisma.aiSkill.findMany({
      orderBy: [{ isActive: 'desc' }, { doormanScore: 'desc' }],
      take: 200,
    })
    return jsonOk({ skills })
  } catch (e) {
    return errorResponse(e)
  }
}

// POST /api/admin/skills — enable | disable | delete
export async function POST(req: NextRequest) {
  try {
    await requireAdminApi()
    const { id, action } = await req.json() as { id: number; action: 'enable' | 'disable' | 'delete' }
    if (!id || !action) return errorResponse(new Error('Missing id or action'))

    if (action === 'delete') {
      await prisma.aiSkill.delete({ where: { id } })
      return jsonOk({ deleted: true })
    }

    const updated = await prisma.aiSkill.update({
      where: { id },
      data:  { isActive: action === 'enable' },
    })
    return jsonOk({ skill: updated })
  } catch (e) {
    return errorResponse(e)
  }
}
