import { requireAdmin } from '@/lib/auth'
import HealthClient from './HealthClient'

export default async function HealthPage() {
  await requireAdmin()
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">admin · health</div>
        <h1 className="display text-4xl">
          Who answered the <span className="italic text-gold">summons</span>?
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          Probes every champion across all 12 arenas with a 10-token test call.
          Shows which keys are valid, which model ids the providers actually accept,
          and the exact error when one rejects you.
        </p>
      </div>
      <HealthClient />
    </div>
  )
}
