'use client'

import { useState } from 'react'
import Link from 'next/link'

type Plan = {
  id: string
  name: string
  tagline: string
  monthlyCents: number
  yearlyCents: number
  thresholdCents: number
  monthlyFormatted: string
  yearlyFormatted: string
  workflows: 'all' | string[]
  modes: string[]
  costMultiplierBps: number
  perks: string[]
  badge: string
  tone: 'ivory' | 'bronze' | 'gold' | 'ember'
  limits: {
    perKeyRpm: number
    perKeyRpd: number
    perUserRpd: number | 'unlimited'
    longCtxRpm: number | 'unlimited' | 'locked'
  }
}

export default function PlansClient({
  plans,
  currentPlanId,
}: {
  plans: Plan[]
  currentPlanId: string | null
}) {
  const [cadence, setCadence] = useState<'monthly' | 'yearly'>('monthly')

  return (
    <>
      <div className="flex justify-center mb-8">
        <div className="inline-flex p-1 rounded-lg bg-bg/60 border border-border/60 backdrop-blur">
          <CadenceTab active={cadence === 'monthly'} onClick={() => setCadence('monthly')}>
            Monthly
          </CadenceTab>
          <CadenceTab active={cadence === 'yearly'} onClick={() => setCadence('yearly')}>
            Yearly
            <span className="ml-2 text-[10px] font-mono uppercase tracking-widest text-success">
              save 20%
            </span>
          </CadenceTab>
        </div>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
        {plans.map((p) => (
          <PlanCard
            key={p.id}
            plan={p}
            cadence={cadence}
            isCurrent={currentPlanId === p.id}
          />
        ))}
      </div>
    </>
  )
}

function CadenceTab({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-5 py-2 rounded-md text-sm font-medium transition ${
        active
          ? 'bg-gradient-to-b from-bronze/25 to-bronze/5 text-gold border border-bronze/40 shadow-glow'
          : 'text-ivory/55 hover:text-ivory'
      }`}>
      {children}
    </button>
  )
}

function PlanCard({
  plan, cadence, isCurrent,
}: { plan: Plan; cadence: 'monthly' | 'yearly'; isCurrent: boolean }) {
  const toneMap = {
    ivory:  { border: 'border-ivory/15', badge: 'text-ivory/60', glow: '' },
    bronze: { border: 'border-bronze/40', badge: 'text-bronze',   glow: 'shadow-card' },
    gold:   { border: 'border-gold/40',   badge: 'text-gold',     glow: 'shadow-glowGold' },
    ember:  { border: 'border-accent/50', badge: 'text-accent',   glow: 'shadow-glow' },
  }[plan.tone]

  const recommend = plan.id === 'champion'
  const free = plan.monthlyCents === 0

  const priceCents = cadence === 'monthly' ? plan.monthlyCents : plan.yearlyCents
  const monthlyEquivalentCents = cadence === 'yearly'
    ? Math.round(plan.yearlyCents / 12)
    : plan.monthlyCents

  // Plans page deep-links to /dashboard/billing?preset=<amount-in-USD>.
  // For yearly we send the yearly amount as one top-up; for monthly we send
  // the monthly tier number.
  const topUpDollars = Math.max(20, Math.round(priceCents / 100))
  const cta = free
    ? { href: '/login?ref=', label: 'Start here' }
    : isCurrent
      ? { href: '/dashboard/billing?preset=' + topUpDollars, label: "You're on this tier" }
      : { href: '/dashboard/billing?preset=' + topUpDollars, label: cadence === 'yearly' ? `Pay $${topUpDollars} yearly` : `Pay $${topUpDollars} / month` }

  return (
    <div className={`card ${toneMap.border} ${toneMap.glow} relative flex flex-col`}>
      {recommend && (
        <div className="absolute -top-3 left-5 px-2.5 py-0.5 text-[10px] font-mono tracking-widest uppercase rounded-full bg-bronze text-bg">
          most pick this
        </div>
      )}
      {isCurrent && (
        <div className="absolute -top-3 right-5 px-2.5 py-0.5 text-[10px] font-mono tracking-widest uppercase rounded-full bg-success text-bg">
          you&apos;re here
        </div>
      )}

      <div className={`text-3xl ${toneMap.badge} font-display`}>{plan.badge}</div>
      <div className="display text-3xl mt-2 text-ivory">{plan.name}</div>
      <div className="text-sm italic text-ivory/55 mt-1">{plan.tagline}</div>

      <div className="mt-6">
        {free ? (
          <div className={`font-display text-4xl ${toneMap.badge}`}>Free</div>
        ) : (
          <>
            <div className="flex items-baseline gap-1">
              <span className={`font-display text-4xl ${toneMap.badge}`}>
                ${Math.round(monthlyEquivalentCents / 100)}
              </span>
              <span className="font-mono text-xs text-ivory/45">/mo</span>
            </div>
            {cadence === 'yearly' && (
              <div className="font-mono text-[10px] text-ivory/40 mt-1">
                ${(plan.yearlyCents / 100).toFixed(0)} billed yearly · saves ${((plan.monthlyCents * 12 - plan.yearlyCents) / 100).toFixed(0)}
              </div>
            )}
          </>
        )}
        <div className="mt-2 text-xs text-ivory/40">
          {plan.costMultiplierBps < 10000
            ? `${100 - plan.costMultiplierBps / 100}% lower per-call cost`
            : free
              ? 'Standard per-call cost'
              : 'Standard per-call cost'}
        </div>
      </div>

      <ul className="mt-6 space-y-2 text-sm text-ivory/75 leading-relaxed flex-1">
        {plan.perks.map((p) => (
          <li key={p} className="flex items-start gap-2">
            <span className={`${toneMap.badge} mt-0.5`}>✦</span>
            <span>{p}</span>
          </li>
        ))}
      </ul>

      <div className="mt-5 pt-4 border-t border-border/40">
        <div className={`text-[10px] font-mono uppercase tracking-widest ${toneMap.badge} mb-2`}>
          rate limits
        </div>
        <div className="space-y-1 text-[11px] font-mono text-ivory/55 leading-relaxed">
          <div>· {plan.limits.perKeyRpm} req/min per key</div>
          <div>· {plan.limits.perKeyRpd.toLocaleString()} req/day per key</div>
          <div>· {plan.limits.perUserRpd === 'unlimited' ? '∞' : plan.limits.perUserRpd.toLocaleString()} req/day per user</div>
          <div>· Long-context: {
            plan.limits.longCtxRpm === 'locked' ? <span className="text-danger/70">locked</span>
              : plan.limits.longCtxRpm === 'unlimited' ? <span className={toneMap.badge}>unthrottled</span>
              : `${plan.limits.longCtxRpm}/min`
          }</div>
        </div>
      </div>

      <div className="mt-6 pt-5 border-t border-border/40">
        <Link
          href={cta.href}
          className={free || isCurrent ? 'btn btn-secondary w-full' : 'btn btn-primary w-full'}>
          {cta.label}
        </Link>
      </div>
    </div>
  )
}
