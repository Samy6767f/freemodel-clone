import { prisma } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import SupportClient from './SupportClient'

export default async function AdminSupportPage() {
  await requireAdmin()
  const msgs = await prisma.supportMessage.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  const rows = msgs.map((m) => ({
    id: m.id, email: m.email, body: m.body, status: m.status,
    createdAt: m.createdAt.toISOString(),
  }))
  return <SupportClient initial={rows} />
}
