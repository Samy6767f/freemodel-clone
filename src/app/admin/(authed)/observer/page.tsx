import { requireAdmin } from '@/lib/auth'
import ObserverClient from './ObserverClient'

export default async function ObserverPage() {
  await requireAdmin()
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">admin · observer</div>
        <h1 className="display text-4xl">
          The Observer <span className="italic text-gold">watches.</span>
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          A Groq llama-3.3-70b reads the last 6 hours of council telemetry and writes
          a report every 6 hours (Vercel cron). It surfaces failing models, latency
          drift, and quietly broken workflows so we can fix them before users see it.
        </p>
      </div>
      <ObserverClient />
    </div>
  )
}
