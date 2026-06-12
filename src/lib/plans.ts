// Plan tiers. Lower tiers unlock fewer arenas (workflows) — a "part of the
// brain" gating that nudges free users to top up. Tier auto-upgrades the
// instant lifetimePaidCents crosses a threshold, no manual selection needed:
// the user just tops up the amount they want and the plan follows.
//
// There are two pricing cadences: monthly (the threshold below is the minimum
// monthly recharge to claim the tier) and yearly (20% off — same access, one
// big payment). priceCentsMonthly / priceCentsYearly describe the marketing
// numbers; thresholdCents is what's actually enforced — lifetime paid totals
// only need to clear this to auto-upgrade.

import type { Workflow, DepthMode } from './router'

export type PlanId = 'initiate' | 'champion' | 'hero' | 'demigod'

export type Plan = {
  id: PlanId
  name: string
  tagline: string
  /** Lifetime paid cents required to auto-claim this tier. */
  thresholdCents: number
  /** Marketing monthly price in cents. */
  priceCentsMonthly: number
  /** Yearly price in cents (20% off vs 12× monthly). */
  priceCentsYearly: number
  /** Allowed workflows. 'all' means every workflow including future ones. */
  workflows: Workflow[] | 'all'
  /** Allowed depth modes. */
  modes: DepthMode[]
  /** Per-workflow cost multiplier — higher tiers get a discount. */
  costMultiplierBps: number   // 10000 = 100%, 8000 = 20% off, etc.
  perks: string[]
  badge: string
  tone: 'ivory' | 'bronze' | 'gold' | 'ember'
}

export const PLANS: Record<PlanId, Plan> = {
  initiate: {
    id: 'initiate',
    name: 'Initiate',
    tagline: 'Step into the arena',
    thresholdCents: 0,
    priceCentsMonthly: 0,
    priceCentsYearly: 0,
    // Initiate gets EVERY arena except long_context (genuinely more expensive
    // per call). Mode stays fast-only so the depth ladder still drives upgrades.
    workflows: ['trivial','chat','short_code','big_code','research','deep_reasoning','math','creative','translation','tool_call','vision'],
    modes: ['fast'],
    costMultiplierBps: 10000,
    badge: '◇',
    tone: 'ivory',
    perks: [
      '$1 free trial credit',
      '11 of 12 arenas open — every workflow except long context',
      'Fast mode (1 champion, ~1-2s)',
      'Tier upgrades automatically the moment you top up',
    ],
  },
  champion: {
    id: 'champion',
    name: 'Champion',
    tagline: 'Three minds. One verdict.',
    thresholdCents: 2000,                     // $20 lifetime
    priceCentsMonthly: 2000,                  // $20/mo
    priceCentsYearly: 19200,                  // $192/yr ($16/mo equivalent — 20% off)
    workflows: ['trivial','chat','short_code','big_code','research','deep_reasoning','math','creative','translation','tool_call','vision'],
    modes: ['fast', 'balanced'],
    costMultiplierBps: 10000,
    badge: '◆',
    tone: 'bronze',
    perks: [
      'Balanced mode — 3 champions race in parallel, a judge picks the strongest',
      'All everyday arenas: code, reasoning, math, creative, vision, tools, translation',
      'Standard per-call cost',
      'Champion-tier rate limits — 30 rpm, 2,000/day',
    ],
  },
  hero: {
    id: 'hero',
    name: 'Hero',
    tagline: 'Reason. Compute. Remember.',
    thresholdCents: 5000,                     // $50 lifetime
    priceCentsMonthly: 5000,                  // $50/mo
    priceCentsYearly: 48000,                  // $480/yr ($40/mo equivalent — 20% off)
    workflows: 'all',
    modes: ['fast', 'balanced'],
    costMultiplierBps: 9000,                  // 10% lower per-call
    badge: '✦',
    tone: 'gold',
    perks: [
      'Akashic Vault — the 1M-token long-context arena',
      '10% lower per-call cost',
      'Priority routing on Cohere rerank',
      'Hero-tier rate limits — 60 rpm, 5,000/day',
    ],
  },
  demigod: {
    id: 'demigod',
    name: 'Demigod',
    tagline: 'The full council. Max depth. No ceiling.',
    thresholdCents: 7000,                     // $70 lifetime
    priceCentsMonthly: 7000,                  // $70/mo
    priceCentsYearly: 67200,                  // $672/yr ($56/mo equivalent — 20% off)
    workflows: 'all',
    modes: ['fast', 'balanced', 'max'],
    costMultiplierBps: 7500,                  // 25% lower per-call
    badge: '⚡',
    tone: 'ember',
    perks: [
      'Max mode unlocked — 5 champions + judge + Voice synthesizer',
      'Cohere Tribunal rerank on reasoning + math',
      '25% lower per-call cost',
      'No throttling on long-context arenas',
    ],
  },
}

export const PLAN_ORDER: PlanId[] = ['initiate', 'champion', 'hero', 'demigod']

/** Resolve which plan a user is on, given their lifetime paid total. */
export function planFor(lifetimePaidCents: number): Plan {
  for (const id of [...PLAN_ORDER].reverse()) {
    const p = PLANS[id]
    if (lifetimePaidCents >= p.thresholdCents) return p
  }
  return PLANS.initiate
}

export function planById(id: string): Plan {
  return (PLANS as any)[id] ?? PLANS.initiate
}

/** Strict check — both workflow AND depth mode must be in the user's plan.
 *  Used by /v1/chat/completions (API keys) AND /api/playground/chat (UI). */
export function canRun(
  plan: Plan,
  workflow: Workflow,
  mode: DepthMode,
): { ok: true } | { ok: false; reason: string; suggestUpgrade: PlanId } {
  if (plan.workflows !== 'all' && !plan.workflows.includes(workflow)) {
    const next = PLAN_ORDER[PLAN_ORDER.indexOf(plan.id) + 1] ?? 'demigod'
    return {
      ok: false,
      reason: `${workflow.replace(/_/g,' ')} arena is locked on the ${plan.name} tier.`,
      suggestUpgrade: next,
    }
  }
  if (!plan.modes.includes(mode)) {
    // Find the cheapest plan that actually includes the requested mode so we
    // don't over-suggest. Before this fix: initiate requesting 'balanced' was
    // told to upgrade to 'hero' ($50) when 'champion' ($20) already unlocks it.
    const cheapest = PLAN_ORDER.find((id) => PLANS[id].modes.includes(mode)) ?? 'demigod'
    return {
      ok: false,
      reason: `${mode} depth is locked on the ${plan.name} tier.`,
      suggestUpgrade: cheapest as PlanId,
    }
  }
  return { ok: true }
}

/** Clamp a user-requested mode down to what the plan allows. Used by
 *  the request entrypoint when a user explicitly asks for a depth they
 *  haven't paid for — instead of erroring, silently degrade to the highest
 *  mode they ARE allowed. (Caller can still error if they prefer hard
 *  rejection — this helper is opt-in.) */
export function clampModeToPlan(plan: Plan, requested: DepthMode): DepthMode {
  if (plan.modes.includes(requested)) return requested
  // Walk down the depth ladder until we find one they have.
  const ladder: DepthMode[] = ['max', 'balanced', 'fast']
  for (const m of ladder) if (plan.modes.includes(m)) return m
  return 'fast'
}
