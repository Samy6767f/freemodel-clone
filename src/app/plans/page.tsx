import Link from 'next/link'
import { PLANS, PLAN_ORDER, planFor } from '@/lib/plans'
import { TIER_LIMITS } from '@/lib/rate-limit-tier'
import { getUserOrNull } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'
import PlansClient from './PlansClient'

export const metadata = {
  title: 'Plans — Achilles',
  description: 'Pay nothing to start. The brain unlocks the more you use it.',
}

export default async function PlansPage() {
  const user = await getUserOrNull()
  const currentPlanId = user ? planFor(user.lifetimePaidCents).id : null

  return (
    <main className="min-h-screen relative">
      <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
      <div
        className="absolute inset-x-0 top-0 h-[500px] pointer-events-none"
        style={{ background: 'radial-gradient(ellipse 800px 400px at 50% 0%, rgba(255,107,53,0.18), transparent 60%)' }}
        aria-hidden
      />

      <nav className="sticky top-0 z-20 border-b border-border/60 backdrop-blur-xl bg-bg/60">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="group flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-lg font-bold shadow-glow">
              Α
            </div>
            <div>
              <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
              <div className="text-[10px] text-ivory/40 font-mono tracking-[0.15em] leading-none mt-0.5">COUNCIL · AI</div>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            {user ? (
              <Link href="/dashboard" className="btn btn-primary">Dashboard</Link>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost">Sign in</Link>
                <Link href="/login?ref=" className="btn btn-primary">Get started</Link>
              </>
            )}
          </div>
        </div>
      </nav>

      <section className="relative max-w-6xl mx-auto px-6 pt-20 pb-12 text-center">
        <div className="eyebrow mb-3">plans</div>
        <h1 className="display text-6xl">
          The brain <span className="italic text-gold">unlocks</span> the more you use it.
        </h1>
        <p className="mt-5 text-ivory/65 max-w-2xl mx-auto text-lg leading-relaxed">
          Start free. No card. Top up to claim a tier and unlock more of the council.
          Pay monthly, or save 20% on yearly.
        </p>
        <div className="mt-6 inline-flex items-center gap-3 text-xs font-mono text-ivory/45">
          <span>● tier auto-upgrades when lifetime spend hits a threshold</span>
          <span>● cancel anytime</span>
        </div>
      </section>

      <section className="relative max-w-7xl mx-auto px-6 pb-20">
        <PlansClient
          currentPlanId={currentPlanId}
          plans={PLAN_ORDER.map((id) => {
            const p = PLANS[id]
            const lim = TIER_LIMITS[p.id]
            const HUGE = Number.MAX_SAFE_INTEGER
            return {
              id: p.id,
              name: p.name,
              tagline: p.tagline,
              monthlyCents: p.priceCentsMonthly,
              yearlyCents: p.priceCentsYearly,
              thresholdCents: p.thresholdCents,
              monthlyFormatted: formatCents(p.priceCentsMonthly),
              yearlyFormatted: formatCents(p.priceCentsYearly),
              workflows: p.workflows === 'all' ? 'all' : p.workflows,
              modes: p.modes,
              costMultiplierBps: p.costMultiplierBps,
              perks: p.perks,
              badge: p.badge,
              tone: p.tone,
              limits: {
                perKeyRpm: lim.perKeyRpm,
                perKeyRpd: lim.perKeyRpd,
                perUserRpd: lim.perUserRpd === HUGE ? 'unlimited' as const : lim.perUserRpd,
                longCtxRpm: lim.longCtxRpm === 0 ? 'locked' as const
                  : lim.longCtxRpm === HUGE ? 'unlimited' as const
                  : lim.longCtxRpm,
              },
            }
          })}
        />
      </section>

      <section className="relative max-w-4xl mx-auto px-6 pb-24">
        <div className="card">
          <h2 className="display text-2xl mb-4">How tier upgrades work</h2>
          <div className="grid md:grid-cols-2 gap-6 text-sm text-ivory/70">
            <div>
              <div className="eyebrow mb-2">automatic</div>
              <p>
                You don&apos;t pick a tier. Your tier is decided by your <em>lifetime paid total</em>.
                The moment that total crosses a threshold, the next arena and depth-mode unlocks.
                No subscription to manage, no plan to downgrade.
              </p>
            </div>
            <div>
              <div className="eyebrow mb-2">enforcement</div>
              <p>
                Plan limits apply to <em>both</em> the dashboard playground and any API key you
                generate. If your plan doesn&apos;t include the <em>max</em> depth or the
                <em> deep reasoning</em> arena, requests for them return 402 with a nudge.
              </p>
            </div>
          </div>
        </div>
      </section>

      <footer className="relative border-t border-border/60 py-8 text-center text-xs text-ivory/40 font-mono">
        Achilles · council AI gateway · {new Date().getFullYear()}
      </footer>
    </main>
  )
}
