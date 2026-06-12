import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { features } from '@/lib/env'
import { planFor, PLAN_ORDER, PLANS } from '@/lib/plans'
import PlaygroundClient from './PlaygroundClient'

export default async function PlaygroundPage() {
  const user = await requireUser()
  // Find or create a "playground" API key for this user so they don't need
  // to copy-paste their own key into the form. Marked with a special label.
  const PLAY_LABEL = '__playground__'
  let pgKey = await prisma.apiKey.findFirst({
    where: { userId: user.id, label: PLAY_LABEL, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  })
  if (!pgKey) {
    const { generateApiKey } = await import('@/lib/crypto')
    const k = generateApiKey()
    pgKey = await prisma.apiKey.create({
      data: { userId: user.id, prefix: k.prefix, hash: k.hash, label: PLAY_LABEL },
    })
  }

  const plan = planFor(user.lifetimePaidCents)
  const nextPlanId = PLAN_ORDER[PLAN_ORDER.indexOf(plan.id) + 1]
  const nextPlan = nextPlanId ? PLANS[nextPlanId] : null

  return (
    <PlaygroundClient
      councilReady={features.council}
      balanceCents={user.balanceCents}
      plan={{
        id: plan.id,
        name: plan.name,
        allowedModes: plan.modes,
      }}
      nextPlan={nextPlan ? { id: nextPlan.id, name: nextPlan.name } : null}
    />
  )
}
