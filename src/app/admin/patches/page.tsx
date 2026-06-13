import { requireAdmin } from '@/lib/auth'
import { prisma } from '@/lib/db'
import PatchesClient from './PatchesClient'

export default async function PatchesPage() {
  await requireAdmin()

  const patches = await prisma.pendingPatch.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
  })

  const serialised = patches.map((p) => ({
    id:              p.id,
    filePath:        p.filePath,
    newContent:      p.newContent,
    reason:          p.reason,
    improvementGoal: p.improvementGoal,
    bossPersona:     p.bossPersona,
    status:          p.status,
    commitSha:       p.commitSha,
    commitMessage:   p.commitMessage,
    rejectedReason:  p.rejectedReason,
    createdAt:       p.createdAt.toISOString(),
  }))

  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">admin · ai observer</div>
        <h1 className="display text-4xl">
          Pending <span className="italic text-gold">Patches</span>
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          The AI Observer writes patches after the Boss approves them.
          They land here instead of auto-committing — review the diff, then approve or reject.
          Approved patches are syntax-checked again and committed directly to GitHub.
        </p>
      </div>
      <PatchesClient initial={serialised} />
    </div>
  )
}
