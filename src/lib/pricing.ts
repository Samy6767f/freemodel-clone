// Pricing & cost calculation.
//
// Per-model rates per 1M tokens. We charge users a small markup above
// Anthropic's wholesale price. Tweak MARKUP_BPS to set the spread; default 35%.
//
// Keep model IDs in the exact public form. The proxy normalizes aliases.

export const MARKUP_BPS = 3500 // 35% (basis points; 10000 = 100%)

export type ModelPricing = {
  input: number   // USD per 1M input tokens
  output: number  // USD per 1M output tokens
  cacheWrite: number // 1.25x input (5m) — using a single conservative figure
  cacheRead: number  // 0.1x input
}

// Snapshot prices (USD per 1M tokens, before markup). Live source of truth is
// https://platform.claude.com/docs/en/about-claude/models/overview.md — refresh
// these numbers when Anthropic publishes a change.
export const ANTHROPIC_PRICING: Record<string, ModelPricing> = {
  'claude-opus-4-7':   { input: 5,  output: 25, cacheWrite: 6.25, cacheRead: 0.5  },
  'claude-opus-4-6':   { input: 5,  output: 25, cacheWrite: 6.25, cacheRead: 0.5  },
  'claude-sonnet-4-6': { input: 3,  output: 15, cacheWrite: 3.75, cacheRead: 0.3  },
  'claude-haiku-4-5':  { input: 1,  output: 5,  cacheWrite: 1.25, cacheRead: 0.1  },
}

/** Resolve a model id (with date suffixes, "latest", etc.) to a pricing key. */
function resolvePricing(model: string): ModelPricing | null {
  if (ANTHROPIC_PRICING[model]) return ANTHROPIC_PRICING[model]
  // Strip date suffixes like "-20251101".
  const trimmed = model.replace(/-\d{8}$/, '')
  if (ANTHROPIC_PRICING[trimmed]) return ANTHROPIC_PRICING[trimmed]
  return null
}

export type Usage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** Returns cost in USD cents (rounded up). Applies markup. */
export function calculateCostCents(model: string, usage: Usage): number {
  const p = resolvePricing(model)
  // If we can't find pricing, fall back to Opus 4.7 rates so we don't undercharge.
  const rates = p ?? ANTHROPIC_PRICING['claude-opus-4-7']

  const dollars =
    (usage.inputTokens       / 1_000_000) * rates.input +
    (usage.outputTokens      / 1_000_000) * rates.output +
    (usage.cacheReadTokens   / 1_000_000) * rates.cacheRead +
    (usage.cacheWriteTokens  / 1_000_000) * rates.cacheWrite

  const withMarkup = dollars * (1 + MARKUP_BPS / 10_000)
  return Math.max(1, Math.ceil(withMarkup * 100)) // never charge 0 cents for a non-zero call
}

/** Human-readable price for the dashboard, e.g. "$0.0023". */
export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(cents < 100 ? 4 : 2)}`
}

// ────────────────── Council flat pricing ──────────────────
//
// Council requests are billed per (workflow × mode), not per token. Why:
//  - Real cost to us is ~$0 (free providers), so this is pure markup.
//  - Predictable for users — they see a fixed price per call, not a variable.
//  - Scales naturally with depth: fast cheap, max expensive.
//
// Tweak these freely. Numbers are in USD cents.

import type { Workflow, DepthMode } from './router'

export const COUNCIL_PRICING: Record<Workflow, Record<DepthMode, number>> = {
  trivial:        { fast:   1, balanced:   1, max:   2 },
  chat:           { fast:   1, balanced:   3, max:  10 },
  short_code:     { fast:   2, balanced:   5, max:  15 },
  big_code:       { fast:   3, balanced:  10, max:  30 },
  research:       { fast:   2, balanced:   8, max:  20 },
  deep_reasoning: { fast:   3, balanced:  12, max:  35 },
  math:           { fast:   3, balanced:  12, max:  35 },
  creative:       { fast:   2, balanced:   6, max:  18 },
  long_context:   { fast:   4, balanced:  10, max:  25 },
  vision:         { fast:   3, balanced:   8, max:  20 },
  translation:    { fast:   2, balanced:   5, max:  15 },
  tool_call:      { fast:   2, balanced:   5, max:  15 },
}

export function councilCostCents(workflow: Workflow, mode: DepthMode): number {
  return COUNCIL_PRICING[workflow]?.[mode] ?? 5
}
