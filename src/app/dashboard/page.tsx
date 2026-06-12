import Link from 'next/link'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'
import { planFor, PLAN_ORDER, PLANS } from '@/lib/plans'
import { TIER_LIMITS } from '@/lib/rate-limit-tier'

/** Strip the legacy `fm-council:` prefix from old usage rows — we ship as
 *  Achilles now, so the dashboard should always read "achilles:*". */
function brandModelId(m: string): string {
  return m.replace(/^fm-council(:|-)/, 'achilles$1').replace(/^fm-council$/, 'achilles')
}

export default async function DashboardHome() {
  const user = await requireUser()

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [keyCount, recentUsage, recentTx, totalSpend, dailyCalls] = await Promise.all([
    prisma.apiKey.count({ where: { userId: user.id, revokedAt: null } }),
    prisma.usageLog.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.billingTransaction.findMany({
      where: { userId: user.id, kind: { not: 'usage' } },  // payments + bonuses, not debits
      orderBy: { createdAt: 'desc' },
      take: 6,
    }),
    prisma.usageLog.aggregate({
      where: { userId: user.id },
      _sum: { costCents: true },
      _count: true,
    }),
    prisma.usageLog.count({
      where: { userId: user.id, createdAt: { gte: dayAgo } },
    }),
  ])

  const plan = planFor(user.lifetimePaidCents)
  const nextPlanId = PLAN_ORDER[PLAN_ORDER.indexOf(plan.id) + 1]
  const nextPlan = nextPlanId ? PLANS[nextPlanId] : null
  const cents = (n: number) => formatCents(n)

  // ── Daily usage progress (rolling 24h calls vs the per-user daily cap) ──
  // Demigod is effectively unlimited → render an "Unlimited" pill instead.
  const tier = TIER_LIMITS[plan.id as keyof typeof TIER_LIMITS] ?? TIER_LIMITS.initiate
  const dailyCap = tier.perUserRpd
  const isUnlimited = dailyCap >= Number.MAX_SAFE_INTEGER / 2
  const usagePct = isUnlimited ? 0 : Math.min(100, Math.round((dailyCalls / Math.max(1, dailyCap)) * 100))
  // Threshold colours: green < 60%, gold 60-84%, ember 85%+
  const usageTone: 'success' | 'gold' | 'ember' =
    usagePct >= 85 ? 'ember' : usagePct >= 60 ? 'gold' : 'success'

  return (
    <div className="space-y-8">
      {/* Greeting */}
      <div>
        <div className="eyebrow mb-2">overview</div>
        <h1 className="display text-4xl">
          Welcome back,{' '}
          <span className="italic text-gold">{user.name ?? user.email.split('@')[0]}</span>.
        </h1>
      </div>

      {/* Plan tier card */}
      <div className="card flex items-center gap-4">
        <div className={`w-14 h-14 rounded-lg flex items-center justify-center font-display text-3xl ${
          plan.tone === 'ember'  ? 'text-accent' :
          plan.tone === 'gold'   ? 'text-gold' :
          plan.tone === 'bronze' ? 'text-bronze' :
                                   'text-ivory/60'
        } bg-bg/40 border border-border`}>
          {plan.badge}
        </div>
        <div className="flex-1">
          <div className="eyebrow">tier</div>
          <div className="display text-2xl">{plan.name}</div>
          {nextPlan ? (
            <div className="mt-1 text-xs text-ivory/55">
              <span className="text-gold font-mono">{cents(nextPlan.thresholdCents - user.lifetimePaidCents)}</span>
              {' '}more lifetime spend unlocks{' '}
              <Link href="/plans" className="text-gold hover:text-ivory underline-offset-2 hover:underline">{nextPlan.name}</Link>
            </div>
          ) : (
            <div className="mt-1 text-xs text-ivory/55">Top tier reached — every arena, every depth.</div>
          )}
        </div>
        <Link href="/plans" className="btn btn-secondary">See tiers</Link>
      </div>

      {/* Balance hero */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 card card-glow relative overflow-hidden">
          <div
            className="absolute inset-0 pointer-events-none opacity-30"
            style={{
              background:
                'radial-gradient(circle at 80% 50%, rgba(255,107,53,0.25), transparent 60%)',
            }}
          />
          <div className="eyebrow mb-2">balance</div>
          <div className="display text-6xl text-ivory tracking-tight">
            ${(user.balanceCents / 100).toFixed(4)}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/plans" className="btn btn-primary">Add credit →</Link>
            <Link href="/dashboard/playground" className="btn btn-secondary">Open playground</Link>
          </div>
          {user.balanceCents <= 0 && (
            <div className="mt-4 text-sm text-danger">
              ⚠ You&apos;re out of credit. API calls will return 402 until you top up.
            </div>
          )}

          {/* Daily-usage progress bar — sits under the balance hero so the
              user always knows how close they are to their tier's daily cap. */}
          <div className="mt-5 pt-5 border-t border-border/50">
            <div className="flex items-center justify-between text-[11px] font-mono mb-1.5">
              <span className="text-ivory/55 uppercase tracking-wider">daily usage · rolling 24h</span>
              {isUnlimited ? (
                <span className="text-gold">{dailyCalls.toLocaleString()} calls · unlimited</span>
              ) : (
                <span className={
                  usageTone === 'ember' ? 'text-accent' :
                  usageTone === 'gold'  ? 'text-gold' :
                                          'text-ivory/70'
                }>
                  {dailyCalls.toLocaleString()} / {dailyCap.toLocaleString()} calls · {usagePct}%
                </span>
              )}
            </div>
            <div className="h-2 rounded-full bg-bg/60 border border-border/60 overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  isUnlimited      ? 'bg-gradient-to-r from-gold/60 to-accent/60' :
                  usageTone === 'ember' ? 'bg-accent shadow-[0_0_8px_rgba(255,107,53,0.6)]' :
                  usageTone === 'gold'  ? 'bg-gold' :
                                           'bg-success'
                }`}
                style={{ width: isUnlimited ? '100%' : `${Math.max(2, usagePct)}%` }}
              />
            </div>
            {!isUnlimited && usagePct >= 85 && (
              <div className="mt-2 text-[11px] text-accent">
                ⚠ Approaching your daily cap.{' '}
                {nextPlan && (
                  <Link href="/plans" className="underline-offset-2 hover:underline">
                    Upgrade to {nextPlan.name} →
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <MiniStat label="Active keys"  value={String(keyCount)}                                   hint="Manage →"   href="/dashboard/keys" />
          <MiniStat label="Calls (lifetime)" value={String(totalSpend._count)}                      hint="View usage →" href="/dashboard/usage" />
          <MiniStat label="Spent (lifetime)" value={formatCents(totalSpend._sum.costCents ?? 0)}    hint="View tiers →"   href="/plans" mono />
        </div>
      </div>

      {/* Activity + Transactions */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="eyebrow">recent activity</div>
            <Link href="/dashboard/logs" className="text-xs text-bronze hover:text-gold">all →</Link>
          </div>
          {recentUsage.length === 0 ? (
            <EmptyState
              icon="◌"
              text="No requests yet."
              cta={<Link href="/dashboard/playground" className="text-gold hover:text-ivory">try the playground →</Link>}
            />
          ) : (
            <ul className="space-y-1.5">
              {recentUsage.map((u) => (
                <li key={u.id} className="flex justify-between items-center py-1.5 px-2 rounded hover:bg-panel2 group">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-ivory/85 truncate">{brandModelId(u.model)}</div>
                    <div className="font-mono text-[10px] text-ivory/40">
                      {new Date(u.createdAt).toLocaleTimeString()}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xs text-ivory/70">{u.inputTokens + u.outputTokens} tok</div>
                    <div className="font-mono text-[10px] text-accent">{formatCents(u.costCents)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="eyebrow">recent payments</div>
            <Link href="/dashboard/transactions" className="text-xs text-bronze hover:text-gold">see all →</Link>
          </div>
          {recentTx.length === 0 ? (
            <div className="py-6 text-center">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-success/30 bg-success/10 text-success text-xs font-mono">
                <span className="text-base">🎁</span> Signup bonus · +$1.00
              </div>
              <p className="text-xs text-ivory/50 mt-3">No top-ups yet. <Link href="/plans" className="text-gold hover:text-ivory underline-offset-2 hover:underline">Add credit →</Link></p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {recentTx.map((t) => {
                const label =
                  t.kind === 'signup_bonus'   ? 'Signup bonus' :
                  t.kind === 'referral_bonus' ? 'Referral bonus' :
                  t.kind === 'topup'          ? 'Top-up' :
                  t.kind === 'manual_credit'  ? 'Manual credit' :
                  t.kind.replace(/_/g, ' ')
                const isCredit = t.amountCents >= 0
                return (
                  <li key={t.id} className="flex justify-between items-center py-1.5 px-2 rounded hover:bg-panel2">
                    <div className="min-w-0">
                      <div className="text-sm text-ivory/85 capitalize">{label}</div>
                      <div className="font-mono text-[10px] text-ivory/40">
                        {t.status} · {new Date(t.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className={`font-mono text-sm ${isCredit ? 'text-success' : 'text-ivory/70'}`}>
                      {isCredit ? '+' : '-'}{formatCents(Math.abs(t.amountCents))}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Referral nudge */}
      <div className="card flex flex-col md:flex-row items-start md:items-center gap-4">
        <div className="text-3xl text-gold">⛓</div>
        <div className="flex-1">
          <div className="font-medium text-ivory">Get $10. Give $10.</div>
          <div className="text-sm text-ivory/55 mt-0.5">
            Share your referral code <code className="kbd ml-1">{user.referralCode}</code> — you both get $10 when they sign up.
          </div>
        </div>
        <Link href="/dashboard/referral" className="btn btn-secondary">Share →</Link>
      </div>
    </div>
  )
}

function MiniStat({ label, value, hint, href, mono }: {
  label: string; value: string; hint: string; href: string; mono?: boolean
}) {
  return (
    <Link href={href} className="card block hover:border-bronze/40 transition group">
      <div className="eyebrow">{label}</div>
      <div className={`mt-1 text-2xl text-ivory ${mono ? 'font-mono' : 'font-semibold'}`}>{value}</div>
      <div className="mt-1 text-xs text-bronze/70 group-hover:text-gold">{hint}</div>
    </Link>
  )
}

function EmptyState({ icon, text, cta }: { icon: string; text: string; cta?: React.ReactNode }) {
  return (
    <div className="text-center py-8 text-ivory/40">
      <div className="text-3xl mb-2 opacity-50">{icon}</div>
      <div className="text-sm">{text}</div>
      {cta && <div className="mt-2 text-sm">{cta}</div>}
    </div>
  )
}
