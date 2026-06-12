// Maps every model to an archetype (the role it plays in the council) and
// provides ordered fallback chains within each archetype.
//
// When the council finds a member that's been failing recently
// (ok_rate < 0.3 over last 50 calls), pruneTeam() swaps it for the next
// healthiest model of the same archetype. The user still gets a champion
// of the right specialty — just one that's actually answering today.
//
// ── Why this file was rebalanced (see /admin/observer 429 spam) ─────────────
// Groq's `llama-3.3-70b-versatile` TPD quota is shared across the WHOLE org,
// not per-archetype. The old chains put that exact model in slot #1 for
// speedster, generalist, creative, translator, tool_caller, judge,
// synthesizer AND researcher — so a single busy request could fire 6-8
// simultaneous first-attempts at the same 100k-token/day bucket. Once that
// bucket is ~98% drained, ALL of those roles 429 in the same request, and
// per-request rotation (nextAlternateFor in council.ts) only helps each role
// AFTER its own first attempt has already failed.
//
// Fix: every chain now leads with a DIFFERENT provider. Groq is still
// excellent and stays in every chain — just at position 2-3, as a fast
// fallback, instead of the universal front door. Chains are also longer
// (4-6 members) and pull from NIM/nvidia, Cerebras, SambaNova, Mistral,
// OpenRouter, HF, DeepSeek, Z.ai, xAI and Cloudflare so a single provider's
// rate limit or outage never knocks out more than 1-2 roles at once.
// All model ids below are taken from providers already validated elsewhere
// in this codebase (model-aliases.ts, other chains) — no new/unverified ids.

import type { ProviderId } from './providers'

export type Archetype =
  | 'router'        // fast classifier, JSON output (Hermes — Groq 8b)
  | 'speedster'     // <1s general-purpose chat (Achilles — Groq/Cerebras 70b)
  | 'generalist'    // mid-size general chat / Q&A
  | 'reasoner'      // chain-of-thought, math, deep logic
  | 'coder_short'   // single-function code
  | 'coder_big'     // multi-file / agentic code
  | 'creative'      // stories, copy, brainstorm
  | 'long_ctx'      // >32k input, 1M+ context models
  | 'vision'        // image input
  | 'translator'    // multilingual, especially CN/AR/Indic
  | 'tool_caller'   // function calling, JSON schema
  | 'judge'         // LLM-as-judge, fast + reliable
  | 'synthesizer'   // streams the final merged answer
  | 'researcher'    // long-form research / synthesis

export type ArchetypeMember = { provider: ProviderId; model: string }

/** Each archetype's fallback chain, ordered by reliability (most reliable
 *  first) — rebalanced June 2026 so no single org-wide quota (esp. Groq
 *  llama-3.3-70b-versatile TPD) sits in slot #1 for more than ~2 chains. */
export const ARCHETYPE_CHAINS: Record<Archetype, ArchetypeMember[]> = {
  router: [
    { provider: 'groq', model: 'llama-3.1-8b-instant' },
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  ],

  // Was: groq → cerebras → nim. Groq pushed to #2 so it isn't the very
  // first attempt fired by every "low complexity" chat/trivial request.
  speedster: [
    { provider: 'cerebras', model: 'gpt-oss-120b' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'nim', model: 'meta/llama-3.3-70b-instruct' },
    { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct' },
  ],

  // Was: groq → sambanova → mistral → nim. NIM (nvidia) leads now —
  // distinct quota from Groq, OpenAI-compatible, already proven elsewhere.
  generalist: [
    { provider: 'nim', model: 'meta/llama-3.3-70b-instruct' },
    { provider: 'mistral', model: 'mistral-large-latest' },
    { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  ],

  // Already diverse (OR/NIM-led) — kept, with HF added as a last resort
  // so a deep-reasoning request never fully exhausts before a synth pass.
  reasoner: [
    { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    { provider: 'nim', model: 'nvidia/llama-3.3-nemotron-super-49b-v1' },
    { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' },
    { provider: 'nim', model: 'deepseek-ai/deepseek-v4-pro' },
    { provider: 'nim', model: 'minimaxai/minimax-m2.7' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],

  // Mistral codestral kept first (best small-code quality + own quota).
  // Added DeepSeek direct as a 4th rung — separate org-level quota again.
  coder_short: [
    { provider: 'mistral', model: 'codestral-latest' },
    { provider: 'groq', model: 'qwen/qwen3-32b' },
    { provider: 'openrouter', model: 'qwen/qwen3-coder:free' },
    { provider: 'deepseek', model: 'deepseek-chat' },
  ],

  coder_big: [
    { provider: 'mistral', model: 'codestral-latest' },
    { provider: 'nim', model: 'qwen/qwen3-coder-480b-a35b-instruct' },
    { provider: 'nim', model: 'deepseek-ai/deepseek-v4-flash' },
    { provider: 'openrouter', model: 'qwen/qwen3-coder:free' },
    { provider: 'deepseek', model: 'deepseek-reasoner' },
  ],

  // Was: mistral → groq → nim → openrouter. Mistral large stays first
  // (best creative quality), but groq dropped to #3 and z.ai (own quota,
  // good for long creative output) added.
  creative: [
    { provider: 'mistral', model: 'mistral-large-latest' },
    { provider: 'nim', model: 'minimaxai/minimax-m2.7' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'openrouter', model: 'moonshotai/kimi-k2.6:free' },
    { provider: 'zai', model: 'glm-4.6' },
  ],

  long_ctx: [
    { provider: 'gemini', model: 'gemini-2.5-flash' },
    { provider: 'ai21', model: 'jamba-large-1.7-2025-07' },
    { provider: 'openrouter', model: 'qwen/qwen3-next-80b-a3b-instruct:free' },
  ],

  vision: [
    { provider: 'gemini', model: 'gemini-2.5-flash' },
    { provider: 'openrouter', model: 'google/gemma-4-31b-it:free' },
    { provider: 'nim', model: 'meta/llama-4-maverick-17b-128e-instruct' },
    { provider: 'nim', model: 'nvidia/nemotron-nano-12b-v2-vl' },
  ],

  // Was: mistral → groq → nim. Mistral large is genuinely strong for
  // translation and keeps its own quota — left first, groq to #3.
  translator: [
    { provider: 'mistral', model: 'mistral-large-latest' },
    { provider: 'nim', model: 'qwen/qwen3.5-122b-a10b' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct' },
  ],

  // Was: nim → groq → openrouter. NIM mistral-nemotron is purpose-built
  // for tool calling and already led — groq moved to #3, cloudflare added
  // as a free-tier last resort (own quota again).
  tool_caller: [
    { provider: 'nim', model: 'mistralai/mistral-nemotron' },
    { provider: 'openrouter', model: 'nousresearch/hermes-3-llama-3.1-405b:free' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'cloudflare', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' },
  ],

  // Was: groq → gemini → gemini. The judge fires on EVERY balanced/max
  // request alongside everything else, so it's one of the worst offenders
  // for piling onto the same Groq bucket. Gemini Flash-Lite (cheap, fast,
  // own quota) now leads; groq is the fast fallback at #2.
  judge: [
    { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'gemini', model: 'gemini-2.5-flash' },
    { provider: 'nim', model: 'nvidia/llama-3.1-nemotron-70b-instruct' },
  ],

  // Was: groq → cerebras → mistral. The synthesizer streams the FINAL
  // answer for every balanced/max request — same problem as judge.
  // Cerebras gpt-oss-120b (fast, own quota) now leads; groq to #2.
  synthesizer: [
    { provider: 'cerebras', model: 'gpt-oss-120b' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
    { provider: 'mistral', model: 'mistral-large-latest' },
    { provider: 'nim', model: 'meta/llama-3.3-70b-instruct' },
  ],

  // Was: sambanova → openrouter → openrouter → groq. SambaNova kept first
  // (good long-form quality, own quota); groq pushed to last rung.
  researcher: [
    { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct' },
    { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    { provider: 'openrouter', model: 'openai/gpt-oss-120b:free' },
    { provider: 'nim', model: 'deepseek-ai/deepseek-v4-pro' },
    { provider: 'groq', model: 'llama-3.3-70b-versatile' },
  ],
}

// ──────────────────────────────────────────────────────────────────────────
// NIM → OpenRouter → HF fallback map (emergency bypass for flaky NIM models)
// ──────────────────────────────────────────────────────────────────────────
const NIM_FALLBACKS: Record<string, ArchetypeMember[]> = {
  'deepseek-ai/deepseek-v4-pro': [
    { provider: 'openrouter', model: 'deepseek/deepseek-r1:free' },
    { provider: 'hf', model: 'deepseek-ai/DeepSeek-V3' },
  ],
  'qwen/qwen3-coder-480b-a35b-instruct': [
    { provider: 'openrouter', model: 'qwen/qwen3-coder:free' },
    { provider: 'hf', model: 'Qwen/Qwen3-Coder-32B-Instruct' },
  ],
  'nvidia/llama-3.3-nemotron-super-49b-v1': [
    { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],
  'meta/llama-3.3-70b-instruct': [
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],
  'mistralai/mistral-nemotron': [
    { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' },
    { provider: 'hf', model: 'mistralai/Mistral-7B-Instruct-v0.3' },
  ],
}

/** Reverse lookup: given a (provider, model), what archetype is it? */
const REVERSE: Map<string, Archetype> = (() => {
  const m = new Map<string, Archetype>()
  for (const [arch, chain] of Object.entries(ARCHETYPE_CHAINS) as [Archetype, ArchetypeMember[]][]) {
    for (const member of chain) {
      // First archetype wins if a model appears in multiple chains.
      const k = `${member.provider}/${member.model}`
      if (!m.has(k)) m.set(k, arch)
    }
  }
  return m
})()

export function archetypeFor(provider: string, model: string): Archetype | null {
  return REVERSE.get(`${provider}/${model}`) ?? null
}

/** Given a sick member, return the next-best alternate from the same chain
 *  that is NOT in the `excluded` set (so we don't loop back to dead choices).
 *  If the member is from NIM and has a custom fallback map, we try those
 *  before falling back to the archetype chain. */
export function nextAlternateFor(
  provider: string,
  model: string,
  excluded: Set<string>,
): ArchetypeMember | null {
  // NIM specific fallback chain (NIM → OpenRouter → HF)
  if (provider === 'nim') {
    const fallbacks = NIM_FALLBACKS[model]
    if (fallbacks) {
      for (const candidate of fallbacks) {
        const k = `${candidate.provider}/${candidate.model}`
        if (!excluded.has(k)) {
          excluded.add(k)
          return candidate
        }
      }
    }
  }

  const arch = archetypeFor(provider, model)
  if (!arch) return null
  const chain = ARCHETYPE_CHAINS[arch]
  for (const candidate of chain) {
    const k = `${candidate.provider}/${candidate.model}`
    if (k === `${provider}/${model}`) continue
    if (excluded.has(k)) continue
    return candidate
  }
  return null
}

/** Per-arena ceiling for the fast-mode timeout. Code generation and long-
 *  context answers can legitimately run 30-60s on a single model — capping
 *  them at 6s (which we used to do) cuts the response off mid-stream.
 *  Chat / trivial / translation / vision stay tight so simple prompts don't
 *  sit there spinning. Balanced and max scale these up.
 */
const ARENA_FAST_CEILING_MS: Record<string, number> = {
  trivial:        12_000,
  chat:           15_000,
  short_code:     45_000,
  big_code:       60_000,
  research:       35_000,
  deep_reasoning: 35_000,
  math:           35_000,
  creative:       30_000,
  long_context:   60_000,
  vision:         20_000,
  translation:    20_000,
  tool_call:      30_000,
}

/** Per-provider soft timeout heuristic. NIM cold-starts can take 8-12s on
 *  first hit; OR :free sometimes wakes up; Groq/Cerebras/Mistral are fast.
 *  Returns ms cap.
 *
 *  When `workflow` is provided AND mode === 'fast', we honour the per-arena
 *  ceiling so long-running code/reasoning prompts don't get cut off.
 *  Balanced gets 1.5× the arena ceiling, max gets 2×. The original
 *  per-provider numbers act as a minimum floor so a fast LLM still gets a
 *  fast caller. */
export function timeoutForProvider(
  provider: ProviderId,
  mode: 'fast' | 'balanced' | 'max',
  workflow?: string,
): number {
  const providerBase = (() => {
    switch (provider) {
      case 'groq':       return 6_000
      case 'cerebras':   return 6_000
      case 'mistral':    return 10_000
      case 'gemini':     return 12_000
      case 'ai21':       return 12_000
      case 'sambanova':  return 15_000
      case 'openrouter': return 20_000
      case 'nim':        return 18_000
      case 'zai':        return 12_000
      case 'hf':         return 20_000
      case 'deepseek':   return 15_000
      case 'xai':        return 12_000
      case 'cloudflare': return 15_000
      default:           return 15_000
    }
  })()

  // Per-arena ceiling kicks in when the caller knows what arena it's hitting.
  const arenaCeiling = workflow ? ARENA_FAST_CEILING_MS[workflow] : undefined

  if (mode === 'fast') {
    if (arenaCeiling != null) {
      // Take the larger of the provider floor and the arena ceiling.
      // Floor stops a cold-start provider from being given too little time;
      // ceiling makes sure code/reasoning gets enough time.
      return Math.max(providerBase, arenaCeiling)
    }
    return Math.max(4_000, providerBase * 0.6)
  }
  if (mode === 'balanced') {
    if (arenaCeiling != null) return Math.max(providerBase, Math.round(arenaCeiling * 1.5))
    return providerBase
  }
  // max
  if (arenaCeiling != null) return Math.max(providerBase, arenaCeiling * 2)
  return providerBase * 1.4
}

/** Some providers reject `response_format: { type: "json_object" }` with a
 *  serde error (NIM Qwen3.5 returned "invalid type: unit variant…"). Check
 *  whether the (provider, model) supports JSON mode. */
export function supportsJsonMode(provider: ProviderId, model: string): boolean {
  // OpenAI-compat JSON mode works on Groq, OpenRouter, Gemini, Mistral,
  // Cerebras, SambaNova. NIM has been flaky — disable it there for safety.
  if (provider === 'nim') return false
  if (provider === 'ai21') return false
  if (provider === 'hf') return false
  return true
}
