import { prisma } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'
import PaymentsClient from './PaymentsClient'

export default async function AdminPaymentsPage() {
  await requireAdmin()
  const txs = await prisma.billingTransaction.findMany({
    where: { kind: { in: ['upi', 'crypto'] } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { user: { select: { email: true } } },
  })

  const rows = txs.map((t) => ({
    id: t.id,
    userEmail: t.user.email,
    kind: t.kind,
    status: t.status,
    amountCents: t.amountCents,
    amountFormatted: formatCents(t.amountCents),
    note: t.note,
    payCurrency: t.payCurrency,
    payAmount: t.payAmount,
    proofUrl: t.proofUrl,
    externalId: t.externalId,
    createdAt: t.createdAt.toISOString(),
  }))

  return <PaymentsClient initial={rows} />
}
