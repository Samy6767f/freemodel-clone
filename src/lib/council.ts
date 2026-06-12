// Council orchestrator — turns a (workflow, mode) decision into an answer.
//
// Flow:
//   1. Look up the model team for (workflow × mode) in COUNCIL_REGISTRY.
//   2. Fast mode → single call, just stream it back.
//   3. Balanced mode → fan out to 3 models in parallel, judge picks best, stream.
//   4. Max mode → fan out to 5 in parallel, rerank/judge top 3, synthesizer
//      merges them, then stream the synthesizer output.
//
// Diversity is the key design choice: each team mixes labs (Meta, DeepSeek,
// Alibaba, Mistral, Google, NVIDIA, MiniMax, etc) so we don't get 5 variants
// of the same answer.

import {
  callChat, streamChat, availableProviders, cohereRerank,
  type ChatMessage, type ProviderId, type CallResult,
} from './providers'
import type { Workflow, DepthMode, RouteDecision } from './router'
import { env } from './env'
import { logEvent, getModelHealth } from './telemetry'
import { nextAlternateFor, timeoutForProvider, supportsJsonMode } from './archetypes'
import { buildSystem, withPersona } from './personas'
import { cleanAnswer } from './answerPolish'
import { withCodeExecution } from './codeExec'

// ── Card-fence preservation ───────────────────────────────────────────────
// When searchAugmentMessages injects a weather/crypto/currency/sports/wiki/
// math card, the worker model emits the card JSON inside a fenced block
// (e.g. ```weather\n{...}\n```). The polish and synthesizer passes MUST NOT
// rewrite or drop these blocks — they render as UI cards client-side.
//
// Strategy: extract all card fences from a draft BEFORE polishing, then
// re-append them verbatim AFTER. The polisher only sees and rewrites the
// prose sentence that precedes the card.

const CARD_FENCE_RE = /\n?(```(?:weather|crypto|currency|sports|timezone|wiki|math|calc)\n[\s\S]*?\n```)\n?/g

/** Also match unlabeled fences whose body is valid card JSON (ok:true).
 *  These are the "ghost" blocks the model emits before the properly-labeled
 *  card fence. We extract AND discard them (not re-attach) since the real
 *  labeled fence will already be reattached. */
const UNLABELED_CARD_FENCE_RE = /\n?```\n([\s\S]*?)\n```\n?/g

/** Split a draft into {prose, cardFences[]}. The polisher gets only prose;
 *  card fences are re-appended verbatim after the polish.
 *  Also strips unlabeled fences whose body is valid card JSON — these are
 *  ghost blocks the model emits before the real labeled card fence. */
function extractCardFences(text: string): { prose: string; fences: string[] } {
  const fences: string[] = []
  // Step 1: extract labeled card fences.
  let prose = text.replace(CARD_FENCE_RE, (_match, fence: string) => {
    fences.push(fence)
    return '\n'
  }).trim()
  // Step 2: strip unlabeled fences that contain card JSON (ok:true).
  // Only when we already have a labeled fence — avoids stripping real code blocks.
  if (fences.length > 0) {
    prose = prose.replace(UNLABELED_CARD_FENCE_RE, (_match, body: string) => {
      try {
        const j = JSON.parse(body.trim())
        if (j && j.ok === true) return '\n'  // ghost block — discard
      } catch { /* not JSON — keep */ }
      return _match
    })
  }
  return { prose: prose.trim(), fences }
}

/** Re-join prose + fences into the final answer. */
function reattachCardFences(prose: string, fences: string[]): string {
  if (fences.length === 0) return prose
  return prose.trimEnd() + '\n\n' + fences.join('\n\n')
}

/** When does fanning out to a panel actually help?
 *
 *  Diversity is useful when the answer benefits from different angles —
 *  research (compare sources), big_code (multi-file plans), deep_reasoning
 *  (catch logic errors), math (catch arithmetic). For chat, creative,
 *  short_code, trivial, etc., a single strong model + a polish pass beats
 *  averaging 3-5 models into a synthesized blob.
 *
 *  Rule:
 *   - mode === 'fast'     → never fan out.
 *   - mode === 'max'      → always fan out (user asked for the council).
 *   - mode === 'balanced' → fan out ONLY for diversity-positive arenas. */
const FAN_OUT_ARENAS = new Set<Workflow>([
  'research', 'big_code', 'deep_reasoning', 'math',
])
function shouldFanOut(workflow: Workflow, mode: DepthMode): boolean {
  if (mode === 'fast') return false
  if (mode === 'max') return true
  return FAN_OUT_ARENAS.has(workflow)
}

/** Per-arena output-token ceiling. The router's estimated_output_tokens
 *  routinely undershoots (it said ~1900 for a full anime landing page that
 *  needed 5000+); these floors give long-form arenas room to breathe so
 *  synth doesn't get cut off mid-section. */
function maxTokensFor(workflow: Workflow, mode: DepthMode): number {
  const base: Record<Workflow, number> = {
    trivial:        300,
    chat:           800,
    short_code:     1500,
    big_code:       5000,
    research:       2500,
    deep_reasoning: 3500,
    math:           2500,
    creative:       4500,
    long_context:   5000,
    vision:         1500,
    translation:    2500,
    tool_call:      1500,
  }
  const b = base[workflow] ?? 1000
  if (mode === 'fast')     return Math.round(b * 0.7)
  if (mode === 'balanced') return b
  return Math.round(b * 1.4)  // max
}

export type CouncilMember = { provider: ProviderId; model: string; role?: string }

export type CouncilTeam = {
  members: CouncilMember[]
  judge: CouncilMember | 'cohere_rerank'
  synthesizer: CouncilMember | null  // null = stream the judge's pick verbatim
}

/** The full 12 × 3 routing table.
 *
 *  Tiers (informally, from the June 2026 health probe):
 *    BEDROCK    Groq, Mistral, AI21 — 100%% alive in probe, fast.
 *    RELIABLE   SambaNova, NIM Nemotron, OR Nemotron :free, Gemini.
 *    FLAKY      NIM DeepSeek/Minimax/Llama-4, NIM Qwen-coder-480b (cold-start
 *               or capacity exhausted), most OR :free non-Nemotron variants.
 *
 *  `fast` mode picks 1 BEDROCK model. `balanced` mixes BEDROCK + RELIABLE.
 *  `max` adds FLAKY for diversity but pruneTeam() skips them if their last-6h
 *  ok_rate is below 30%% (see lib/archetypes.ts for fallback chains).
 *
 *  Registry verified against live /v1/models catalogs (June 2026 probe). */
export const COUNCIL_REGISTRY: Record<Workflow, Record<DepthMode, CouncilTeam>> = {
  // ── 1. Trivial ────────────────────────────────────────────────
  // We deliberately *don't* use llama-3.1-8b-instant here even though it's
  // perfect for one-line greetings — it shares the 6k-TPM-per-minute pool
  // with the router, and CLI/SDK callers that send big system prompts (Claude
  // Code is the worst offender) blow the TPM budget on the *router* call,
  // leaving the trivial council with nothing. llama-3.3-70b-versatile has a
  // much higher TPM ceiling on the same key.
  // Strategy: maximize provider DIVERSITY in every chain. The circuit
  // breaker rotates between members on 429/timeout, so longer chains across
  // more providers = fewer user-visible failures. Order roughly: fast/
  // reliable first, exotic/large/slow last. Eleven providers are in rotation:
  // groq, cerebras, nim, openrouter, gemini, mistral, sambanova, zai, ai21,
  // hf, cohere(judge-only).

  // ── 1. Trivial / Greeting ─────────────────────────────────────
  trivial: {
    fast:     team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:meta/llama-3.3-70b-instruct'],
                                                                                                 'gemini:gemini-2.5-flash-lite', null),
    balanced: team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:meta/llama-3.3-70b-instruct',
                    'gemini:gemini-2.5-flash-lite'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:meta/llama-3.3-70b-instruct',
                    'gemini:gemini-2.5-flash', 'mistral:mistral-small-latest'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
  },

  // ── 2. Chat / Q&A (highest-volume arena) ──────────────────────
  chat: {
    fast:     team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b',
                    'nim:meta/llama-3.3-70b-instruct', 'nim:nvidia/llama-3.1-nemotron-70b-instruct',
                    'xai:grok-3-mini'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['deepseek:deepseek-chat', 'mistral:mistral-large-latest',
                    'groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b',
                    'nim:nvidia/llama-3.1-nemotron-70b-instruct', 'sambanova:Meta-Llama-3.3-70B-Instruct',
                    'xai:grok-3-mini'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'deepseek:deepseek-chat'),
    max:      team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:nvidia/llama-3.1-nemotron-70b-instruct',
                    'mistral:mistral-large-latest', 'sambanova:Meta-Llama-3.3-70B-Instruct',
                    'openrouter:openai/gpt-oss-120b:free', 'openrouter:meta-llama/llama-3.3-70b-instruct:free',
                    'zai:glm-4.6', 'hf:meta-llama/Llama-3.3-70B-Instruct',
                    'nim:nvidia/llama-3.1-nemotron-ultra-253b-v1', 'deepseek:deepseek-chat',
                    'xai:grok-3-mini'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
  },

  // ── 3. Short Code ─────────────────────────────────────────────
  short_code: {
    fast:     team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'openrouter:qwen/qwen3-coder:free', 'groq:qwen/qwen3-32b'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'openrouter:qwen/qwen3-coder:free', 'groq:qwen/qwen3-32b', 'cerebras:gpt-oss-120b',
                    'sambanova:Qwen2.5-Coder-32B-Instruct'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'groq:llama-3.3-70b-versatile'),
    max:      team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'nim:deepseek-ai/deepseek-v4-pro', 'openrouter:qwen/qwen3-coder:free',
                    'openrouter:agentica-org/deepcoder-14b-preview:free', 'sambanova:Qwen2.5-Coder-32B-Instruct',
                    'cerebras:gpt-oss-120b', 'groq:qwen/qwen3-32b'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'groq:llama-3.3-70b-versatile'),
  },

  // ── 4. Big Code ───────────────────────────────────────────────
  big_code: {
    fast:     team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'openrouter:qwen/qwen3-coder:free'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'nim:deepseek-ai/deepseek-v4-pro', 'openrouter:qwen/qwen3-coder:free',
                    'sambanova:Qwen2.5-Coder-32B-Instruct', 'cerebras:gpt-oss-120b'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
    max:      team(['mistral:codestral-latest', 'nim:qwen/qwen3-coder-480b-a35b-instruct',
                    'nim:nvidia/nemotron-3-ultra-550b-a55b',
                    'nim:deepseek-ai/deepseek-v4-pro', 'nim:deepseek-ai/deepseek-v4-flash',
                    'sambanova:DeepSeek-V3.1', 'openrouter:qwen/qwen3-coder:free',
                    'openrouter:openai/gpt-oss-120b:free', 'cerebras:gpt-oss-120b',
                    'groq:qwen/qwen3-32b', 'deepseek:deepseek-chat'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
  },

  // ── 5. Research / Compare ─────────────────────────────────────
  research: {
    fast:     team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b',
                    'nim:nvidia/llama-3.1-nemotron-70b-instruct', 'sambanova:Meta-Llama-3.3-70B-Instruct'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['deepseek:deepseek-chat', 'mistral:mistral-large-latest',
                    'nim:nvidia/llama-3.1-nemotron-70b-instruct', 'openrouter:nvidia/nemotron-3-super-120b-a12b:free',
                    'sambanova:Meta-Llama-3.3-70B-Instruct', 'cerebras:gpt-oss-120b'],
                                                                                                 'deepseek:deepseek-chat', 'mistral:mistral-large-latest'),
    max:      team(['sambanova:Meta-Llama-3.3-70B-Instruct', 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
                    'openrouter:openai/gpt-oss-120b:free', 'mistral:mistral-large-latest',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1', 'nim:deepseek-ai/deepseek-v4-pro',
                    'openrouter:qwen/qwen3-235b-a22b:free', 'zai:glm-4.6', 'cerebras:gpt-oss-120b',
                    'groq:llama-3.3-70b-versatile', 'openrouter:nvidia/nemotron-3-super-120b-a12b:free', 'deepseek:deepseek-chat'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
  },

  // ── 6. Deep Reasoning ─────────────────────────────────────────
  deep_reasoning: {
    fast:     team(['openrouter:nvidia/nemotron-3-super-120b-a12b:free', 'nim:nvidia/llama-3.3-nemotron-super-49b-v1',
                    'sambanova:DeepSeek-R1', 'openrouter:deepseek/deepseek-r1:free'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['openrouter:nvidia/nemotron-3-ultra-550b-a55b:free', 'nim:nvidia/llama-3.3-nemotron-super-49b-v1',
                    'openrouter:openai/gpt-oss-120b:free', 'sambanova:DeepSeek-R1',
                    'openrouter:deepseek/deepseek-r1:free', 'nim:deepseek-ai/deepseek-r1'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['nim:nvidia/nemotron-3-ultra-550b-a55b', 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1',
                    'sambanova:DeepSeek-R1', 'nim:deepseek-ai/deepseek-v4-pro', 'nim:deepseek-ai/deepseek-r1',
                    'openrouter:openai/gpt-oss-120b:free', 'openrouter:qwen/qwq-32b:free',
                    'openrouter:microsoft/mai-ds-r1:free', 'openrouter:deepseek/deepseek-r1-0528:free',
                    'deepseek:deepseek-reasoner', 'openrouter:deepseek/deepseek-r1:free'],
                                                                                                 'cohere_rerank', 'groq:llama-3.3-70b-versatile'),
  },

  // ── 7. Math / Proofs ──────────────────────────────────────────
  math: {
    fast:     team(['openrouter:nvidia/nemotron-3-super-120b-a12b:free', 'nim:nvidia/llama-3.3-nemotron-super-49b-v1',
                    'sambanova:DeepSeek-R1', 'openrouter:deepseek/deepseek-r1:free'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['openrouter:nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter:openai/gpt-oss-120b:free',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1', 'sambanova:DeepSeek-R1',
                    'nim:deepseek-ai/deepseek-r1', 'openrouter:qwen/qwq-32b:free'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['nim:nvidia/nemotron-3-ultra-550b-a55b', 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1',
                    'openrouter:openai/gpt-oss-120b:free', 'nim:deepseek-ai/deepseek-v4-pro',
                    'nim:minimaxai/minimax-m2.7', 'sambanova:DeepSeek-R1', 'openrouter:deepseek/deepseek-r1:free',
                    'openrouter:qwen/qwen3-235b-a22b:free'],
                                                                                                 'cohere_rerank', 'groq:llama-3.3-70b-versatile'),
  },

  // ── 8. Creative ───────────────────────────────────────────────
  creative: {
    fast:     team(['mistral:mistral-large-latest', 'nim:minimaxai/minimax-m2.7',
                    'openrouter:moonshotai/kimi-k2.6:free', 'cerebras:gpt-oss-120b'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['deepseek:deepseek-chat', 'mistral:mistral-large-latest',
                    'nim:minimaxai/minimax-m2.7', 'openrouter:moonshotai/kimi-k2.6:free',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1', 'cerebras:gpt-oss-120b'],
                                                                                                 'deepseek:deepseek-chat', 'mistral:mistral-large-latest'),
    max:      team(['mistral:mistral-large-latest', 'groq:llama-3.3-70b-versatile',
                    'nim:minimaxai/minimax-m2.7', 'openrouter:moonshotai/kimi-k2.6:free',
                    'openrouter:openai/gpt-oss-120b:free', 'nim:nvidia/llama-3.1-nemotron-70b-instruct',
                    'zai:glm-4.6', 'cerebras:gpt-oss-120b'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
  },

  // ── 9. Long Context ───────────────────────────────────────────
  long_context: {
    fast:     team(['gemini:gemini-2.5-flash', 'ai21:jamba-large-1.7-2025-07',
                    'openrouter:qwen/qwen3-next-80b-a3b-instruct:free'],
                                                                                                 'gemini:gemini-2.5-flash-lite', null),
    balanced: team(['gemini:gemini-2.5-flash', 'ai21:jamba-large-1.7-2025-07',
                    'openrouter:qwen/qwen3-next-80b-a3b-instruct:free', 'nim:qwen/qwen3.5-122b-a10b',
                    'gemini:gemini-2.5-pro'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['gemini:gemini-2.5-pro', 'gemini:gemini-2.5-flash', 'ai21:jamba-large-1.7-2025-07',
                    'openrouter:qwen/qwen3-next-80b-a3b-instruct:free', 'nim:qwen/qwen3.5-122b-a10b',
                    'openrouter:meta-llama/llama-4-maverick:free'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
  },

  // ── 10. Vision / OCR ──────────────────────────────────────────
  vision: {
    fast:     team(['gemini:gemini-2.5-flash', 'nim:nvidia/nemotron-nano-12b-v2-vl',
                    'openrouter:google/gemma-4-31b-it:free', 'sambanova:Llama-3.2-11B-Vision-Instruct'],
                                                                                                 'gemini:gemini-2.5-flash-lite', null),
    balanced: team(['gemini:gemini-2.5-flash', 'nim:nvidia/nemotron-nano-12b-v2-vl',
                    'openrouter:google/gemma-4-31b-it:free', 'sambanova:Llama-3.2-90B-Vision-Instruct',
                    'mistral:pixtral-large-latest', 'nim:meta/llama-4-maverick-17b-128e-instruct'],
                                                                                                 'gemini:gemini-2.5-flash-lite', null),
    max:      team(['gemini:gemini-2.5-pro', 'gemini:gemini-2.5-flash',
                    'nim:meta/llama-4-maverick-17b-128e-instruct', 'nim:nvidia/nemotron-nano-12b-v2-vl',
                    'mistral:pixtral-large-latest', 'sambanova:Llama-3.2-90B-Vision-Instruct',
                    'openrouter:google/gemma-4-31b-it:free', 'openrouter:meta-llama/llama-4-scout:free'],
                                                                                                 'gemini:gemini-2.5-flash-lite', null),
  },

  // ── 11. Translation / Multilingual ────────────────────────────
  translation: {
    fast:     team(['mistral:mistral-large-latest', 'groq:llama-3.3-70b-versatile',
                    'nim:qwen/qwen3.5-122b-a10b', 'gemini:gemini-2.5-flash'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['mistral:mistral-large-latest', 'groq:llama-3.3-70b-versatile',
                    'nim:qwen/qwen3.5-122b-a10b', 'gemini:gemini-2.5-flash',
                    'openrouter:meta-llama/llama-3.3-70b-instruct:free', 'sambanova:Meta-Llama-3.3-70B-Instruct'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['mistral:mistral-large-latest', 'gemini:gemini-2.5-pro', 'nim:qwen/qwen3.5-122b-a10b',
                    'nim:meta/llama-4-maverick-17b-128e-instruct', 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
                    'groq:llama-3.3-70b-versatile', 'sambanova:Meta-Llama-3.3-70B-Instruct', 'zai:glm-4.6'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
  },

  // ── 12. Function / Tool Calling ───────────────────────────────
  tool_call: {
    fast:     team(['nim:mistralai/mistral-nemotron', 'groq:llama-3.3-70b-versatile',
                    'cerebras:gpt-oss-120b', 'mistral:mistral-large-latest'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['nim:mistralai/mistral-nemotron', 'groq:llama-3.3-70b-versatile',
                    'cerebras:gpt-oss-120b', 'openrouter:nousresearch/hermes-3-llama-3.1-405b:free',
                    'mistral:mistral-large-latest', 'sambanova:Meta-Llama-3.3-70B-Instruct'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['nim:mistralai/mistral-nemotron', 'openrouter:nousresearch/hermes-3-llama-3.1-405b:free',
                    'nim:qwen/qwen3-coder-480b-a35b-instruct', 'groq:llama-3.3-70b-versatile',
                    'mistral:mistral-large-latest', 'cerebras:gpt-oss-120b',
                    'sambanova:Meta-Llama-3.3-70B-Instruct', 'gemini:gemini-2.5-pro'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
  },
}

/** Compact helper so the registry is readable. "provider:model" → team. */
function team(memberSpecs: string[], judgeSpec: string | 'cohere_rerank', synthSpec: string | null): CouncilTeam {
  return {
    members: memberSpecs.map(parseSpec),
    judge: judgeSpec === 'cohere_rerank' ? 'cohere_rerank' : parseSpec(judgeSpec),
    synthesizer: synthSpec ? parseSpec(synthSpec) : null,
  }
}

function parseSpec(s: string): CouncilMember {
  const i = s.indexOf(':')
  return { provider: s.slice(0, i) as ProviderId, model: s.slice(i + 1) }
}

// ────────────────── Runner ──────────────────

export type CouncilResult = {
  /** AsyncGenerator yielding text chunks to stream to the client. */
  stream: AsyncGenerator<string, CouncilStats, void>
  /** Resolved before the first chunk is emitted — used for the routing banner. */
  decisionEcho: RouteDecision
  team: CouncilTeam
}

export type CouncilStats = {
  totalInputTokens: number
  totalOutputTokens: number
  perMember: { provider: ProviderId; model: string; ok: boolean; latencyMs: number; tokensOut: number; error?: string }[]
  judgeUsed: string
  synthesizerUsed: string | null
  totalLatencyMs: number
  /** True if zero members produced a draft — caller should not bill the user. */
  allMembersFailed?: boolean
}

/** Decide whether a (provider, model) is healthy enough to convene. A model
 *  is "sick" if its last-6h success rate is below 30%% over at least 5 calls.
 *  Models we've never called are treated as healthy (give them a chance). */
async function isHealthy(provider: string, model: string): Promise<boolean> {
  try {
    // Long-window check (6h) — catches sustained brokenness.
    const longH = await getModelHealth(provider, model, 6 * 60 * 60 * 1000)
    if (longH.calls >= 5 && longH.okRate < 0.3) return false

    // Circuit-breaker (last 2 min) — catches acute throttling. If a provider
    // has 5+ consecutive failures in the last 120s, skip it for the next
    // minute. Stops cascading 429s from sticking us to a throttled model.
    const acuteH = await getModelHealth(provider, model, 2 * 60 * 1000)
    if (acuteH.calls >= 5 && acuteH.okRate < 0.2) return false

    return true
  } catch {
    return true                          // telemetry down → don't gate calls
  }
}

/** Drop members whose provider key is missing OR who've been failing in the
 *  last 6h. When a member is sick, substitute the next-healthy model of the
 *  same archetype. Returns AT LEAST one member so caller can still error.
 *  Async — runs a quick DB lookup. */
async function pruneTeam(team: CouncilTeam, mode: DepthMode): Promise<CouncilTeam> {
  const avail = availableProviders()
  const triedKeys = new Set<string>()
  const out: CouncilMember[] = []

  for (const original of team.members) {
    let m = original
    let attempts = 0
    while (attempts < 3) {
      attempts++
      const key = `${m.provider}/${m.model}`
      if (triedKeys.has(key)) break
      triedKeys.add(key)
      if (!avail.has(m.provider)) {
        const alt = nextAlternateFor(m.provider, m.model, triedKeys)
        if (!alt || !avail.has(alt.provider)) break
        m = alt
        continue
      }
      if (await isHealthy(m.provider, m.model)) {
        out.push(m)
        break
      }
      const alt = nextAlternateFor(m.provider, m.model, triedKeys)
      if (!alt) break
      m = alt
    }
  }

  // Deduplicate by (provider, model).
  const seen = new Set<string>()
  const finalMembers = out.filter((m) => {
    const k = `${m.provider}/${m.model}`
    if (seen.has(k)) return false
    seen.add(k); return true
  })

  // Dynamic chain ranking — sort survivors by live health (last 6h):
  //   primary key:   okRate (DESC) — never put a flapping model first
  //   secondary key: p50LatencyMs (ASC) — faster wins ties
  // The single-shot path uses members[0]; this guarantees it's the
  // currently-strongest member, not just the one declared first in the
  // static registry. Members with no recent calls get okRate=1 from
  // getModelHealth, so cold paths aren't penalized.
  const scored = await Promise.all(
    finalMembers.map(async (m) => {
      const h = await getModelHealth(m.provider, m.model)
      return { m, okRate: h.okRate, p50: h.p50LatencyMs }
    }),
  )
  scored.sort((a, b) => (b.okRate - a.okRate) || (a.p50 - b.p50))
  const rankedMembers = scored.map((s) => s.m)

  // Keep the original first member if everything got pruned, so we can fail
  // visibly rather than silently changing the answer's character.
  const safeMembers = rankedMembers.length > 0 ? rankedMembers : [team.members[0]]

  // Judge fallback: Groq > Gemini > first member.
  let judge = team.judge
  if (judge !== 'cohere_rerank' && (!avail.has(judge.provider) || !(await isHealthy(judge.provider, judge.model)))) {
    judge = avail.has('groq')
      ? { provider: 'groq', model: 'llama-3.3-70b-versatile' }
      : avail.has('gemini')
        ? { provider: 'gemini', model: 'gemini-2.5-flash-lite' }
        : safeMembers[0]
  }
  if (judge === 'cohere_rerank' && !env.cohereApiKey) {
    judge = avail.has('groq')
      ? { provider: 'groq', model: 'llama-3.3-70b-versatile' }
      : avail.has('gemini')
        ? { provider: 'gemini', model: 'gemini-2.5-flash-lite' }
        : safeMembers[0]
  }

  // Synth fallback: Groq is the streamer-of-last-resort.
  let synth = team.synthesizer
  if (synth && (!avail.has(synth.provider) || !(await isHealthy(synth.provider, synth.model)))) {
    synth = avail.has('groq')
      ? { provider: 'groq', model: 'llama-3.3-70b-versatile' }
      : avail.has('gemini')
        ? { provider: 'gemini', model: 'gemini-2.5-flash' }
        : null
  }

  return { members: safeMembers, judge, synthesizer: synth }
}

/** Music-theory keywords — route these to the Nemotron music model in creative arena. */
const MUSIC_RE = /\b(?:fugue|harmony|harmoni|chord|scale|cadence|counterpoint|melody|melodic|motif|voice\s+leading|bass\s+line|figured\s+bass|tonic|dominant|subdominant|modulation|transposition|tempo|rhythm|meter|time\s+signature|clef|staff|measure|bar|note|quarter\s+note|half\s+note|whole\s+note|eighth\s+note|arpeggio|soprano|alto|tenor|bass\s+voice|baroque|classical\s+music|jazz\s+chord|pentatonic|diatonic|chromatic|atonal|interval|tritone|diminished|augmented)\b/i

// Helper to convert union content to plain string
function sanitizeMessages(msgs: ChatMessage[]): { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; name?: string }[] {
  return msgs.map((m) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : '',
    name: m.name,
  }))
}

/** Keywords that indicate the user wants an image generated. */
const IMAGE_GEN_RE = /\b(?:generate|draw|create|make|render|paint|sketch|show\s+me|produce)\s+(?:an?\s+)?(?:image|picture|photo|illustration|drawing|artwork|painting|sketch|portrait|wallpaper|logo|icon|banner)\b|\b(?:image|picture|photo|illustration)\s+of\b/i

export async function runCouncil(messages: ChatMessage[], decision: RouteDecision): Promise<CouncilResult> {
  const rawTeam = COUNCIL_REGISTRY[decision.workflow][decision.mode]

  // ── Image-gen pre-injection ─────────────────────────────────
  // Detect image-generation intent in the last user message BEFORE the model
  // sees the conversation. If matched: call generateImage(), then prepend a
  // system message with the real image URL so the model can reference it.
  // This runs for any workflow (router may pick 'creative' or 'chat').
  const lastUserRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
  const lastUserText = typeof lastUserRaw === 'string' ? lastUserRaw : ''
  let messagesWithImage = messages
  if (IMAGE_GEN_RE.test(lastUserText)) {
    try {
      const { generateImage } = await import('./imageGen')
      const imgResult = await generateImage(lastUserText.slice(0, 500))
      if (imgResult.ok) {
        // Insert a system message that gives the model the real image URL.
        // The model only needs to echo the markdown tag; it does not fabricate it.
        const imageSystemMsg: ChatMessage = {
          role: 'system',
          content: `[GENERATED IMAGE]\n![generated image](${imgResult.url})\nThe image has been generated. Include the markdown above verbatim in your reply so the user sees it.`,
        }
        messagesWithImage = [...messages, imageSystemMsg]
      }
    } catch {
      // Image generation failed — continue without injection (model will explain gracefully).
    }
  }

  // Music override: if creative arena and music keywords detected, inject
  // the Nemotron music model at position 0 (highest priority member).
  let effectiveTeam = rawTeam
  if (decision.workflow === 'creative') {
    if (MUSIC_RE.test(lastUserText)) {
      const musicModel: CouncilMember = { provider: 'nim', model: 'nvidia/llama-3.3-nemotron-super-49b-v1' }
      effectiveTeam = {
        ...rawTeam,
        members: [musicModel, ...rawTeam.members.filter(
          (m) => !(m.provider === 'nim' && m.model === 'nvidia/llama-3.3-nemotron-super-49b-v1')
        )],
      }
    }
  }

  const team = await pruneTeam(effectiveTeam, decision.mode)

  // ── Vision workflow: pass multimodal messages through as-is ──
  // sanitizeMessages() drops image_url array content. For vision we must
  // preserve the original array-form messages so the vision model sees the image.
  // Also skip persona injection for vision — it interferes with image content.
  if (decision.workflow === 'vision') {
    const stream = (async function* (): AsyncGenerator<string, CouncilStats, void> {
      const started = Date.now()
      const perMember: CouncilStats['perMember'] = []
      const m = team.members[0]
      let tokensOut = 0
      try {
        const gen = streamChat(m.provider, m.model, messagesWithImage, {
          temperature: 0.4,
          maxTokens: maxTokensFor(decision.workflow, decision.mode),
          timeoutMs: timeoutForProvider(m.provider, decision.mode, decision.workflow),
        })
        let res: IteratorResult<string, { inputTokens: number; outputTokens: number }>
        while (!(res = await gen.next()).done) {
          tokensOut += res.value.length
          yield res.value
        }
        const usage = res.value
        perMember.push({ provider: m.provider, model: m.model, ok: true, latencyMs: Date.now() - started, tokensOut: usage.outputTokens || tokensOut })
        return {
          totalInputTokens: usage.inputTokens, totalOutputTokens: usage.outputTokens || tokensOut,
          perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
        }
      } catch (e: any) {
        perMember.push({ provider: m.provider, model: m.model, ok: false, latencyMs: Date.now() - started, tokensOut: 0, error: (e?.message ?? String(e)).slice(0, 140) })
        throw e
      }
    })()
    return { stream: withCodeExecution(stream, lastUserText, decision.workflow), decisionEcho: { ...decision }, team }
  }

  // Sanitize messages once to ensure content is always a string
  const safeMessages = sanitizeMessages(messagesWithImage)

  const stream = (async function* (): AsyncGenerator<string, CouncilStats, void> {
    const started = Date.now()
    const perMember: CouncilStats['perMember'] = []
    let totalInputTokens = 0
    let totalOutputTokens = 0

    // ── SINGLE-SHOT PATH (#1: kill the council for most prompts) ──
    // Used for fast mode AND for balanced mode in arenas where diversity
    // doesn't actually help (chat, creative, short_code, translation, etc).
    // Result: faster, cheaper, and the answer keeps the original model's
    // voice instead of being averaged into mush by a judge+synth.
    if (!shouldFanOut(decision.workflow, decision.mode) && team.members.length >= 1) {
      const m = team.members[0]
      // FIX: Ensure worker messages have string content – use sanitized messages
      const rawWorkerMsgs = withPersona(safeMessages, decision.workflow, 'worker')
      const workerMsgs = rawWorkerMsgs.map((msg: any) => ({
        ...msg,
        content: typeof msg.content === 'string' ? msg.content : '',
      }))
      const wantPolish = decision.mode !== 'fast' && team.synthesizer
      const workerMax = maxTokensFor(decision.workflow, decision.mode)

      // For balanced+polish we collect the draft first, then stream the polish.
      // For fast (no polish) we stream the single model directly — but with a
      // preamble buffer: we hold back the first 400 chars, run cleanAnswer()
      // on them to strip "Sure!", "Here is…", and other RLHF tells the
      // persona prompt failed to suppress, then resume normal streaming.
      if (!wantPolish) {
        // Try the primary worker; if it 429s or dies BEFORE any tokens stream,
        // rotate to the next chain alternate (Cerebras / SambaNova / OR-free).
        // We can only fall back cleanly while nothing has been yielded yet.
        const tried = new Set<string>([`${m.provider}/${m.model}`])
        let currentMember: CouncilMember = m
        let attempts = 0
        const MAX_ATTEMPTS = 3
        retry: while (attempts < MAX_ATTEMPTS) {
          attempts++
          const gen = streamChat(currentMember.provider, currentMember.model, workerMsgs, {
            temperature: 0.4,
            maxTokens: workerMax,
            timeoutMs: timeoutForProvider(currentMember.provider, decision.mode, decision.workflow),
          })
          let tokensOut = 0
          let preambleBuf = ''
          let preambleFlushed = false
          const PREAMBLE_WINDOW = 400
          let res: IteratorResult<string, { inputTokens: number; outputTokens: number }>
          try {
            while (!(res = await gen.next()).done) {
              tokensOut += res.value.length
              if (!preambleFlushed) {
                preambleBuf += res.value
                if (preambleBuf.length >= PREAMBLE_WINDOW || res.value.includes('\n\n')) {
                  yield cleanAnswer(preambleBuf)
                  preambleFlushed = true
                }
                continue
              }
              yield res.value
            }
            if (!preambleFlushed && preambleBuf) yield cleanAnswer(preambleBuf)
            const usage = res.value
            perMember.push({
              provider: currentMember.provider, model: currentMember.model, ok: true,
              latencyMs: Date.now() - started, tokensOut: usage.outputTokens || tokensOut,
            })
            return {
              totalInputTokens: usage.inputTokens, totalOutputTokens: usage.outputTokens || tokensOut,
              perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
            }
          } catch (e: any) {
            // Only rotate if we never yielded anything user-visible.
            perMember.push({
              provider: currentMember.provider, model: currentMember.model, ok: false,
              latencyMs: Date.now() - started, tokensOut: 0,
              error: (e?.message ?? String(e)).slice(0, 140),
            })
            if (preambleFlushed) {
              // Already yielded → can't rotate, surface the error.
              throw e
            }
            const alt = nextAlternateFor(currentMember.provider, currentMember.model, tried)
            if (!alt) throw e
            tried.add(`${alt.provider}/${alt.model}`)
            currentMember = alt
            continue retry
          }
        }
        throw new Error('worker rotation exhausted')
      }

      // ── #4: POLISH PASS ──────────────────────────────────────────
      // 1. Get the draft from the strongest worker in this arena.
      // 2. Hand it to the synthesizer model with the 'polish' role prompt:
      //    "rewrite this into the final answer — strip preamble, tighten,
      //    fix Markdown, keep substance." This is what makes the output
      //    *feel* premium without paying for a flagship base model.
      const draftCall = await callChat(m.provider, m.model, workerMsgs, {
        temperature: 0.6,
        maxTokens: workerMax,
        timeoutMs: timeoutForProvider(m.provider, decision.mode, decision.workflow),
      })
      perMember.push({
        provider: m.provider, model: m.model, ok: true,
        latencyMs: draftCall.latencyMs, tokensOut: draftCall.outputTokens,
      })
      totalInputTokens += draftCall.inputTokens
      totalOutputTokens += draftCall.outputTokens

      const polisher = team.synthesizer!
      const { prose: draftProse, fences: draftFences } = extractCardFences(cleanAnswer(draftCall.text))
      const lastUserMsg = [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? ''
      const lastUser = typeof lastUserMsg === 'string' ? lastUserMsg : ''
      const polishPrompt: ChatMessage[] = [
        { role: 'system', content: buildSystem(decision.workflow, 'polish') },
        {
          role: 'user',
          content: `User's question:\n${lastUser}\n\nDraft to polish:\n${draftProse}\n\nReturn ONLY the polished final answer.`,
        },
      ]
      const polishGen = streamChat(polisher.provider, polisher.model, polishPrompt, {
        temperature: 0.15,
        maxTokens: maxTokensFor(decision.workflow, decision.mode),
        timeoutMs: 60_000,
      })
      let polishOut = 0
      // Same preamble-strip dance for the polish stream — sometimes the
      // polisher itself opens with "Here is the polished answer:".
      let pBuf = ''
      let pFlushed = false
      // Polish-pass fallback: if the polisher 429s or otherwise dies before
      // emitting anything, gracefully stream the cleaned draft instead.
      // Mistral's per-key TPM is tight; without this fallback a single
      // throttled call would surface as a council error.
      let pRes: IteratorResult<string, { inputTokens: number; outputTokens: number }>
      try {
        while (!(pRes = await polishGen.next()).done) {
          polishOut += pRes.value.length
          if (!pFlushed) {
            pBuf += pRes.value
            if (pBuf.length >= 400 || pRes.value.includes('\n\n')) {
              yield cleanAnswer(pBuf)
              pFlushed = true
            }
            continue
          }
          yield pRes.value
        }
        if (!pFlushed && pBuf) yield cleanAnswer(pBuf)
        // Re-attach card fences (weather/crypto/currency/etc) that were stripped
        // before the polish pass so the polisher wouldn't drop them.
        if (draftFences.length > 0) {
          const cardBlock = '\n\n' + draftFences.join('\n\n')
          const CHUNK = 220
          for (let i = 0; i < cardBlock.length; i += CHUNK) yield cardBlock.slice(i, i + CHUNK)
        }
        // Empty-output safety: if polish AND worker both produced essentially
        // nothing, surface the cleaned draft (or a stable fallback).
        if (pBuf.trim().length === 0 && polishOut === 0) {
          const cleanedDraft = cleanAnswer(draftCall.text)
          if (cleanedDraft.trim().length > 0) {
            const CHUNK = 220
            for (let i = 0; i < cleanedDraft.length; i += CHUNK) yield cleanedDraft.slice(i, i + CHUNK)
          } else {
            yield "I couldn't generate a response to that. Try rephrasing the question."
          }
        }
        totalInputTokens += pRes.value.inputTokens
        totalOutputTokens += pRes.value.outputTokens || polishOut
      } catch (e: any) {
        // Polisher failed mid-stream → fall back to the cleaned worker draft.
        // We may have already yielded a partial pBuf; yield the remaining
        // draft minus whatever overlap is plausible. Cheapest approach: if
        // nothing was flushed yet, yield the full cleaned draft. Otherwise,
        // append a separator and yield the rest of the draft.
        const cleanedDraft = cleanAnswer(draftCall.text)
        if (!pFlushed) {
          // Nothing emitted yet — yield the whole draft (fences included). Chunk for streaming.
          const CHUNK = 220
          for (let i = 0; i < cleanedDraft.length; i += CHUNK) yield cleanedDraft.slice(i, i + CHUNK)
        } else if (draftFences.length > 0) {
          // Prose was already flushed but polisher died — still reattach fences.
          const cardBlock = '\n\n' + draftFences.join('\n\n')
          const CHUNK = 220
          for (let i = 0; i < cardBlock.length; i += CHUNK) yield cardBlock.slice(i, i + CHUNK)
        }
        logEvent({
          kind: 'workflow_complete',
          workflow: decision.workflow, mode: decision.mode, ok: true,
          latencyMs: Date.now() - started, tokensIn: 0, tokensOut: 0,
          errorClass: 'capacity',
          errorMsg: `polish fallback: ${e?.message?.slice(0, 120) ?? 'unknown'}`,
        })
      }
      return {
        totalInputTokens, totalOutputTokens, perMember,
        judgeUsed: 'none', synthesizerUsed: `${polisher.provider}/${polisher.model}`,
        totalLatencyMs: Date.now() - started,
      }
    }

    // ── COUNCIL PATH: only research / big_code / deep_reasoning / math /
    //    explicit max — places where diversity genuinely helps. ────────
    // FIX: Ensure worker messages have string content – use sanitized messages
    const rawWorkerMsgs = withPersona(safeMessages, decision.workflow, 'worker')
    const workerMsgs = rawWorkerMsgs.map((msg: any) => ({
      ...msg,
      content: typeof msg.content === 'string' ? msg.content : '',
    }))
    const settled = await Promise.allSettled(
      team.members.map((m) =>
        callChat(m.provider, m.model, workerMsgs, {
          temperature: 0.65,
          maxTokens: maxTokensFor(decision.workflow, decision.mode),
          timeoutMs: timeoutForProvider(m.provider, decision.mode, decision.workflow),
        }),
      ),
    )
    const drafts: { member: CouncilMember; result: CallResult }[] = []
    settled.forEach((s, i) => {
      const m = team.members[i]
      if (s.status === 'fulfilled') {
        drafts.push({ member: m, result: s.value })
        perMember.push({
          provider: m.provider, model: m.model, ok: true,
          latencyMs: s.value.latencyMs, tokensOut: s.value.outputTokens,
        })
        totalInputTokens += s.value.inputTokens
        totalOutputTokens += s.value.outputTokens
      } else {
        perMember.push({
          provider: m.provider, model: m.model, ok: false,
          latencyMs: timeoutForProvider(m.provider, decision.mode, decision.workflow), tokensOut: 0,
          error: (s.reason instanceof Error ? s.reason.message : String(s.reason)).slice(0, 140),
        })
      }
    })

    if (drafts.length === 0) {
      yield `[Council error: all ${team.members.length} members failed. Retry, change mode, or check provider keys at /admin/health.]`
      return {
        totalInputTokens, totalOutputTokens, perMember,
        judgeUsed: 'skipped', synthesizerUsed: null,
        totalLatencyMs: Date.now() - started,
        allMembersFailed: true,
      }
    }

    // ── Judge: pick best draft (or rerank top 3 for synthesis) ────
    let topDrafts: typeof drafts = drafts
    let judgeUsed = 'none'

    if (team.judge === 'cohere_rerank' && env.cohereApiKey && drafts.length > 1) {
      try {
        const lastUserRaw = [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? ''
        const lastUser = typeof lastUserRaw === 'string' ? lastUserRaw : ''
        const ranks = await cohereRerank(lastUser, drafts.map((d) => cleanAnswer(d.result.text)), Math.min(3, drafts.length))
        topDrafts = ranks.map((r) => drafts[r.index]).filter(Boolean)
        judgeUsed = 'cohere/rerank-v3.5'
      } catch {
        // Rerank failed → fall through to LLM-as-judge.
      }
    }
    if (judgeUsed === 'none' && team.judge !== 'cohere_rerank' && drafts.length > 1) {
      try {
        const j = team.judge
        const lastUserRaw = [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? ''
        const lastUser = typeof lastUserRaw === 'string' ? lastUserRaw : ''
        const judgePrompt: ChatMessage[] = [
          {
            role: 'system',
            content: buildSystem(decision.workflow, 'judge') +
              `\n\nYou will receive a question and ${drafts.length} candidate answers. Return STRICT JSON: {"ranking":[<indices 0..N-1 best→worst>],"reason":"<one short sentence>"}. Do not echo the answers, only the JSON.`,
          },
          {
            role: 'user',
            content: `Question:\n${lastUser}\n\nAnswers:\n${drafts
              .map((d, i) => `--- Answer ${i} ---\n${cleanAnswer(d.result.text)}`)
              .join('\n\n')}`,
          },
        ]
        const verdict = await callChat(j.provider, j.model, judgePrompt, {
          temperature: 0, maxTokens: 200, timeoutMs: 12_000,
          extra: supportsJsonMode(j.provider, j.model)
            ? { response_format: { type: 'json_object' } }
            : {},
        })
        const parsed = JSON.parse(verdict.text)
        const ranking: number[] = Array.isArray(parsed.ranking) ? parsed.ranking : []
        const ordered = ranking.map((i) => drafts[i]).filter(Boolean)
        if (ordered.length > 0) topDrafts = ordered.slice(0, Math.min(3, ordered.length))
        judgeUsed = `${j.provider}/${j.model}`
        totalInputTokens += verdict.inputTokens
        totalOutputTokens += verdict.outputTokens
      } catch {
        // Judge failed → keep all drafts, synthesize/pick first.
      }
    }

    // ── Output stage ────────────────────────────────────────────
    // Balanced (no synth): stream the top draft verbatim, chunked.
    // Max (with synth): synthesize top 2-3 drafts and stream the merged answer.
    if (!team.synthesizer) {
      const winner = topDrafts[0]
      // Chunk into ~220-char slices so the client sees streaming output.
      // Run the deterministic cleaner first — the user sees the polished
      // version even when we skipped the synth pass.
      const text = cleanAnswer(winner.result.text)
      const CHUNK = 220
      for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
      return {
        totalInputTokens, totalOutputTokens, perMember,
        judgeUsed, synthesizerUsed: null, totalLatencyMs: Date.now() - started,
      }
    }

    // Synthesizer pass — merge top drafts into a final answer, streamed.
    // Extract card fences from the top draft before synthesis so the synth
    // model doesn't drop them. Re-attach verbatim after streaming is done.
    const { prose: topProse, fences: synthFences } = extractCardFences(cleanAnswer(topDrafts[0].result.text))
    const s = team.synthesizer
    const lastUserRaw = [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? ''
    const lastUser = typeof lastUserRaw === 'string' ? lastUserRaw : ''
    const synthPrompt: ChatMessage[] = [
      {
        role: 'system',
        content: buildSystem(decision.workflow, 'synthesizer'),
      },
      {
        role: 'user',
        content: `User's question:\n${lastUser}\n\nCandidate drafts:\n${[topProse, ...topDrafts.slice(1).map((d) => cleanAnswer(d.result.text))]
          .map((t, i) => `--- Draft ${i + 1} ---\n${t}`)
          .join('\n\n')}\n\nWrite the final answer the user will see.`,
      },
    ]
    let synthTokensOut = 0
    const gen = streamChat(s.provider, s.model, synthPrompt, {
      temperature: 0.3,
      maxTokens: maxTokensFor(decision.workflow, decision.mode),
      timeoutMs: 45_000,
    })
    let res: IteratorResult<string, { inputTokens: number; outputTokens: number }>
    let sBuf = ''
    let sFlushed = false
    while (!(res = await gen.next()).done) {
      synthTokensOut += res.value.length
      if (!sFlushed) {
        sBuf += res.value
        if (sBuf.length >= 400 || res.value.includes('\n\n')) {
          yield cleanAnswer(sBuf)
          sFlushed = true
        }
        continue
      }
      yield res.value
    }
    if (!sFlushed && sBuf) yield cleanAnswer(sBuf)
    // Re-attach card fences that were stripped before the synth pass.
    if (synthFences.length > 0) {
      const cardBlock = '\n\n' + synthFences.join('\n\n')
      const CHUNK = 220
      for (let i = 0; i < cardBlock.length; i += CHUNK) yield cardBlock.slice(i, i + CHUNK)
    }
    totalInputTokens += res.value.inputTokens
    totalOutputTokens += res.value.outputTokens || synthTokensOut

    return {
      totalInputTokens, totalOutputTokens, perMember,
      judgeUsed, synthesizerUsed: `${s.provider}/${s.model}`,
      totalLatencyMs: Date.now() - started,
    }
  })()

  // lastUserText is already computed at the top of runCouncil (before vision branch).
  return { stream: withCodeExecution(stream, lastUserText, decision.workflow), decisionEcho: { ...decision }, team }
}
