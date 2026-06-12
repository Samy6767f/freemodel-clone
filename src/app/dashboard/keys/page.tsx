// /dashboard/keys — list + create + revoke API keys.

import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { getBaseUrl } from '@/lib/url'
import { features } from '@/lib/env'
import KeysClient from './KeysClient'

export default async function KeysPage() {
  const user = await requireUser()
  const keys = await prisma.apiKey.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
  })
  return (
    <KeysClient
      initialKeys={keys.map((k) => ({
        id: k.id, prefix: k.prefix, label: k.label,
        createdAt: k.createdAt.toISOString(),
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
      }))}
      appUrl={getBaseUrl()}
      telegramVerified={!!user.telegramVerifiedAt}
      telegramRequired={features.telegram}
    />
  )
}
