import { prisma } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'
import UsersClient from './UsersClient'

export default async function AdminUsersPage({ searchParams }: { searchParams?: { q?: string } }) {
  await requireAdmin()
  const q = searchParams?.q?.trim() ?? ''
  const users = await prisma.user.findMany({
    where: q ? { OR: [{ email: { contains: q } }, { name: { contains: q } }] } : {},
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { _count: { select: { apiKeys: true, usage: true } } },
  })

  const rows = users.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    balanceCents: u.balanceCents,
    balanceFormatted: formatCents(u.balanceCents),
    isBanned: u.isBanned,
    isAdmin: u.isAdmin,
    referralCode: u.referralCode,
    keys: u._count.apiKeys,
    usage: u._count.usage,
    createdAt: u.createdAt.toISOString(),
  }))

  return <UsersClient initialUsers={rows} initialQ={q} />
}
