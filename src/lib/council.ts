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
    chat:           1200,   // was 800 — chat/fast was only 560 tokens, cutting mid-answer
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
  // fast: trivial/chat/tool_call use 0.7x (still snappy).
  // Substantive workflows use 0.9x so fast mode can finish a complete answer
  // rather than truncating mid-sentence on anything longer than a definition.
  const SUBSTANTIVE: ReadonlySet<string> = new Set([
    'research', 'deep_reasoning', 'math', 'creative', 'short_code', 'big_code',
    'long_context', 'translation',
  ])
  if (mode === 'fast')     return Math.round(b * (SUBSTANTIVE.has(workflow) ? 0.9 : 0.7))
  if (mode === 'balanced') return b
  return Math.round(b * 1.4)  // max
}

export type CouncilMember = { provider: ProviderId; model: string; role?: string }

export type CouncilTeam = {
  members: CouncilMember[]
  judge: CouncilMember | 'cohere_rerank'
  synthesizer: CouncilMember | null  // null = stream the judge's pick verbatim
}

// ── NIM instant fallback map (NIM → OpenRouter → HF) ──────────────────────
const NIM_FALLBACKS: Record<string, CouncilMember[]> = {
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
  // Additional NIM fallbacks
  'deepseek-ai/deepseek-r1': [
    { provider: 'openrouter', model: 'deepseek/deepseek-r1:free' },
    { provider: 'hf', model: 'deepseek-ai/DeepSeek-R1' },
  ],
  'deepseek-ai/deepseek-v4-flash': [
    { provider: 'openrouter', model: 'deepseek/deepseek-chat:free' },
    { provider: 'hf', model: 'deepseek-ai/DeepSeek-V3' },
  ],
  'nvidia/nemotron-3-ultra-550b-a55b': [
    { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],
  'nvidia/llama-3.1-nemotron-ultra-253b-v1': [
    { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],
  'minimaxai/minimax-m2.7': [
    { provider: 'openrouter', model: 'moonshotai/kimi-k2.6:free' },
    { provider: 'hf', model: 'meta-llama/Llama-3.3-70B-Instruct' },
  ],
  'qwen/qwen3.5-122b-a10b': [
    { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b:free' },
    { provider: 'hf', model: 'Qwen/Qwen2.5-72B-Instruct' },
  ],
}

function getNimFallback(model: string, triedKeys: Set<string>): CouncilMember | null {
  const fallbacks = NIM_FALLBACKS[model]
  if (!fallbacks) return null
  for (const fb of fallbacks) {
    const key = `${fb.provider}/${fb.model}`
    if (!triedKeys.has(key)) {
      triedKeys.add(key)
      return fb
    }
  }
  return null
}

// ── Web search & refinement ─────────────────────────────────────────────

// ── needsWebSearch: high-precision, zero-false-positive classifier ────────
//
// Returns true ONLY when the prompt demonstrably requires live/external data
// that NO language model can have in its weights. The bar is deliberately high:
// a single false positive degrades the premium feel of a healthy-model response
// by injecting an unnecessary search round-trip and context noise.
//
// Signal categories (must be unambiguous):
//   1. TEMPORAL ANCHORS — explicit "today / now / current / latest / live" + a
//      topic that genuinely changes (prices, weather, scores, news, status).
//      "What is the current speed of light?" is NOT temporal — physics is stable.
//
//   2. LIVE/REAL-TIME DATA — stock/crypto prices, exchange rates, sports scores,
//      weather forecasts, flight/train status, traffic, election results.
//
//   3. VERY RECENT EVENTS — verbs like "just released", "announced today",
//      "breaking", "leaked" + a noun that would be unknown at training time.
//
//   4. EXPLICIT FETCH INTENT — "check the website", "look up", "search for",
//      "what does [URL] say", direct URL in message.
//
// What is NOT a signal:
//   - General knowledge that happens to mention time ("history of X", "when was
//     Y invented", "what year did Z happen") — model knows this.
//   - Requests about recent but stable knowledge ("explain GPT-4") — model knows.
//   - Subjective/creative/coding/math tasks — never need live data.
//   - Mentions of a year or date in an explanation context, not a lookup context.
//
// Implementation: pure regex — no LLM call, sub-millisecond, fully deterministic.

const _WS_TEMPORAL_PRICE = /\b(?:current|live|real[-\s]?time|right\s+now|as\s+of\s+(?:today|now)|today['s]?|tonight['s]?|this\s+(?:morning|evening|week|month))\b[\s\S]{0,80}\b(?:price|rate|exchange\s+rate|stock|share\s+price|crypto|bitcoin|ethereum|forex|weather|forecast|temperature|humidity|score|result|standing|ranking|lineup|schedule|status|availability|delay|outage|traffic|incident|election|poll|odds)\b/i

const _WS_LIVE_DATA = /\b(?:stock\s+price|share\s+price|market\s+cap|btc\s+price|eth\s+price|crypto\s+price|exchange\s+rate|usd\/[a-z]{3}|[a-z]{3}\/usd|spot\s+price|gold\s+price|oil\s+price|weather\s+(?:in|for|at|forecast)|current\s+temperature|is\s+it\s+raining|live\s+score|(?:match|game)\s+score\s+(?:today|now|live)|breaking\s+news|flight\s+(?:status|delay|cancel)|train\s+(?:status|delay)|server\s+(?:status|outage)|down\s+detector|is\s+\S+\s+down)\b/i

const _WS_VERY_RECENT = /\b(?:just\s+(?:released|announced|launched|dropped|leaked|published)|announced\s+today|released\s+today|breaking[:\s]|latest\s+(?:news|update|patch|version|release)\s+(?:on|for|of|about)|what(?:'s|\s+is)\s+(?:new|happening)\s+(?:in|with|at)|new\s+(?:update|patch|version)\s+for\s+\w+)\b/i

const _WS_EXPLICIT_FETCH = /(?:https?:\/\/\S+)|(?:\b(?:check|look\s+up|search\s+for|fetch|open|visit|browse)\s+(?:the\s+)?(?:website|page|url|link|site)\b)/i

// Negative guard — phrases that look temporal but are NOT live-data needs.
// If any of these match, we override and return false.
const _WS_STABLE_OVERRIDE = /\b(?:history\s+of|origin\s+of|invented|discovered|founded|established|was\s+born|died\s+in|created\s+in|speed\s+of\s+light|constant|theorem|formula|definition\s+of|meaning\s+of|explain\s+(?:how|why|what|the)|how\s+does\s+\S+\s+work|what\s+is\s+(?:a|an|the)\s+\w+\s+(?:algorithm|pattern|concept|principle|formula|equation)|quiz|trivia|riddle)\b/i

/**
 * Returns true iff the prompt requires live/external data no model can know.
 * Evaluated ONCE before any model calls. The result gates ALL search usage:
 *   - healthy model path → web search ONLY if this returns true
 *   - error path → web search always used (model is down), but this also controls
 *     whether the research pre-injection at the start of the stream fires.
 */
export function needsWebSearch(prompt: string): boolean {
  // Stable-knowledge override wins first — prevents false positives.
  if (_WS_STABLE_OVERRIDE.test(prompt)) return false

  return (
    _WS_TEMPORAL_PRICE.test(prompt) ||
    _WS_LIVE_DATA.test(prompt) ||
    _WS_VERY_RECENT.test(prompt) ||
    _WS_EXPLICIT_FETCH.test(prompt)
  )
}

// ── Core web search executor (stub — plug in Tavily / SerpAPI / Brave) ───
async function webSearch(query: string): Promise<string> {
  try {
    // Plug your search API here, e.g.:
    // const res = await fetch(`https://api.tavily.com/search?api_key=${env.tavilyApiKey}&q=${encodeURIComponent(query)}`);
    // const data = await res.json();
    // return data.answer || data.results.slice(0, 5).map((r: any) => `[${r.title}]\n${r.content}`).join('\n\n');
    return '';
  } catch {
    return '';
  }
}

// ── Premium web-search fallback: search → refine → polish ─────────────────
// Called ONLY when a model has errored and all alternates are exhausted.
// Produces a premium-grade answer even when the primary council is down.
async function premiumSearchFallback(
  lastUserText: string,
  originalMessages: ChatMessage[],
  workflow: ReturnType<typeof maxTokensFor> extends number ? string : never,
  maxTok: number,
): Promise<string> {
  // Step 1: Web search
  const searchContext = await webSearch(lastUserText)

  // Step 2: Refinement — inject search context into messages
  const refinedMsgs: ChatMessage[] = searchContext
    ? [
        {
          role: 'system',
          content:
            `You are an expert assistant. The following live web search results have been retrieved for this query.\n\n` +
            `--- Web Search Results ---\n${searchContext}\n--- End Results ---\n\n` +
            `Use these results to ground your answer in current, accurate information. ` +
            `Cite sources where relevant. Be precise and thorough.`,
        },
        ...originalMessages,
      ]
    : originalMessages

  // Step 3: Get a refined draft from the best available backup model
  const refinedBackup: CouncilMember[] = [
    { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b:free' },
    { provider: 'hf',         model: 'meta-llama/Llama-3.3-70B-Instruct' },
    { provider: 'nim',        model: 'nvidia/llama-3.1-nemotron-70b-instruct' },
    { provider: 'groq',       model: 'llama-3.3-70b-versatile' },
  ]
  let refinedDraft = ''
  let refinedInputTokens = 0
  let refinedOutputTokens = 0
  for (const model of refinedBackup) {
    try {
      const result = await callChat(model.provider, model.model, refinedMsgs, {
        temperature: 0.4,
        maxTokens: maxTok,
        timeoutMs: 25000,
      })
      refinedDraft = result.text
      refinedInputTokens = result.inputTokens
      refinedOutputTokens = result.outputTokens
      break
    } catch {
      continue
    }
  }

  if (!refinedDraft) {
    return "I'm having trouble reaching my models right now. Please try again in a moment."
  }

  // Step 4: Premium polish layer — elevates the fallback to flagship quality
  const polishBackup: CouncilMember[] = [
    { provider: 'groq',       model: 'llama-3.3-70b-versatile' },
    { provider: 'mistral',    model: 'mistral-large-latest' },
    { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' },
  ]
  const { prose: rawProse, fences: rawFences } = extractCardFences(cleanAnswer(refinedDraft))
  const polishPrompt: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You are a premium response polisher. You receive a raw draft answer and rewrite it into a ` +
        `flawless, confident, well-structured final answer. Remove all hedging ("I think", "maybe", ` +
        `"it seems"), fix formatting, eliminate redundancy, add precise detail where missing, and ` +
        `ensure the response reads as if produced by the world's best expert on this topic. ` +
        `${searchContext ? 'The draft already incorporates live web search data — keep all citations and facts intact.' : ''} ` +
        `Return ONLY the polished answer, no preamble.`,
    },
    {
      role: 'user',
      content: `Original question:\n${lastUserText}\n\nDraft to polish:\n${rawProse}\n\nReturn ONLY the polished final answer.`,
    },
  ]
  for (const polisher of polishBackup) {
    try {
      const polished = await callChat(polisher.provider, polisher.model, polishPrompt, {
        temperature: 0.15,
        maxTokens: maxTok,
        timeoutMs: 30000,
      })
      const finalText = cleanAnswer(polished.text)
      return reattachCardFences(finalText, rawFences)
    } catch {
      continue
    }
  }

  // If polish step itself failed, return the cleaned draft (still better than error)
  return reattachCardFences(cleanAnswer(refinedDraft), rawFences)
}

async function emergencyAnswer(lastUserText: string, originalMessages?: ChatMessage[], maxTok = 800): Promise<string> {
  // Always search in emergency — model is provably down; web data is our lifeline.
  return premiumSearchFallback(lastUserText, originalMessages ?? [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user',   content: lastUserText },
  ], 'chat', maxTok)
}

async function emergencyWebSearch(query: string): Promise<string> {
  return webSearch(query)
}

// ── Gated refinement: only injects search context when explicitly allowed ──
// `searchAllowed` is the result of needsWebSearch() evaluated before the council.
async function refineWithSearch(
  query: string,
  originalMessages: ChatMessage[],
  searchAllowed: boolean,
): Promise<ChatMessage[]> {
  if (!searchAllowed) return originalMessages     // healthy-model path: block search
  const context = await webSearch(query)
  if (!context) return originalMessages
  return [
    {
      role: 'system',
      content: `Relevant web search results for this query:\n${context}\n\nUse these to ground your answer in current facts.`,
    },
    ...originalMessages,
  ]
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
  // fast: fallback ladder HF → OpenRouter → Groq (reduce Groq dependence)
  trivial: {
    fast:     team(['hf:meta-llama/Llama-3.3-70B-Instruct', 'openrouter:meta-llama/llama-3.3-70b-instruct:free', 'groq:llama-3.3-70b-versatile'], 'gemini:gemini-2.5-flash-lite', null),
    balanced: team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:meta/llama-3.3-70b-instruct',
                    'gemini:gemini-2.5-flash-lite'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
    max:      team(['groq:llama-3.3-70b-versatile', 'cerebras:gpt-oss-120b', 'nim:meta/llama-3.3-70b-instruct',
                    'gemini:gemini-2.5-flash', 'mistral:mistral-small-latest'],
                                                                                                 'groq:llama-3.3-70b-versatile', null),
  },

  // ── 2. Chat / Q&A (highest-volume arena) ──────────────────────
  chat: {
    fast:     team(['hf:meta-llama/Llama-3.3-70B-Instruct', 'openrouter:meta-llama/llama-3.3-70b-instruct:free', 'groq:llama-3.3-70b-versatile'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['mistral:codestral-latest'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['mistral:codestral-latest'], 'groq:llama-3.3-70b-versatile', null),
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
  // Balanced mode expanded: multiple models for diversity, judge changed to Gemini
  research: {
    fast:     team(['hf:meta-llama/Llama-3.3-70B-Instruct', 'openrouter:meta-llama/llama-3.3-70b-instruct:free', 'groq:llama-3.3-70b-versatile'], 'groq:llama-3.3-70b-versatile', null),
    balanced: team(['deepseek:deepseek-chat', 'nim:deepseek-ai/deepseek-v4-pro',
                    'hf:meta-llama/Llama-3.3-70B-Instruct', 'openrouter:openai/gpt-oss-120b:free',
                    'sambanova:Meta-Llama-3.3-70B-Instruct'],
                   'gemini:gemini-2.5-flash-lite', null),
    max:      team(['sambanova:Meta-Llama-3.3-70B-Instruct', 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
                    'openrouter:openai/gpt-oss-120b:free', 'mistral:mistral-large-latest',
                    'nim:nvidia/llama-3.3-nemotron-super-49b-v1', 'nim:deepseek-ai/deepseek-v4-pro',
                    'openrouter:qwen/qwen3-235b-a22b:free', 'zai:glm-4.6', 'cerebras:gpt-oss-120b',
                    'groq:llama-3.3-70b-versatile', 'openrouter:nvidia/nemotron-3-super-120b-a12b:free', 'deepseek:deepseek-chat'],
                                                                                                 'groq:llama-3.3-70b-versatile', 'nim:mistralai/mistral-nemotron'),
  },

  // ── 6. Deep Reasoning ─────────────────────────────────────────
  deep_reasoning: {
    fast:     team(['openrouter:nvidia/nemotron-3-super-120b-a12b:free'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['openrouter:nvidia/nemotron-3-super-120b-a12b:free'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['mistral:mistral-large-latest'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['gemini:gemini-2.5-flash'], 'gemini:gemini-2.5-flash-lite', null),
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
    fast:     team(['gemini:gemini-2.5-flash'], 'gemini:gemini-2.5-flash-lite', null),
    balanced: team(['gemini:gemini-2.5-flash'], 'gemini:gemini-2.5-flash-lite', null),
    max:      team(['gemini:gemini-2.5-pro'], 'gemini:gemini-2.5-flash-lite', null),
  },

  // ── 11. Translation / Multilingual ────────────────────────────
  translation: {
    fast:     team(['mistral:mistral-large-latest'], 'groq:llama-3.3-70b-versatile', null),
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
    fast:     team(['nim:mistralai/mistral-nemotron'], 'groq:llama-3.3-70b-versatile', null),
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
    while (attempts < 5) { // increased from 3 to 5
      attempts++
      const key = `${m.provider}/${m.model}`
      if (triedKeys.has(key)) break
      triedKeys.add(key)
      if (!avail.has(m.provider)) {
        // Use NIM fallback map before generic nextAlternateFor
        let alt: CouncilMember | null = null
        if (m.provider === 'nim') {
          alt = getNimFallback(m.model, triedKeys)
        }
        if (!alt) alt = nextAlternateFor(m.provider, m.model, triedKeys)
        if (!alt || !avail.has(alt.provider)) break
        m = alt
        continue
      }
      if (await isHealthy(m.provider, m.model)) {
        out.push(m)
        break
      }
      let alt: CouncilMember | null = null
      if (m.provider === 'nim') {
        alt = getNimFallback(m.model, triedKeys)
      }
      if (!alt) alt = nextAlternateFor(m.provider, m.model, triedKeys)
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

  // Dynamic chain ranking — sort survivors by provider priority, health, latency
  const PROVIDER_PRIORITY: Record<string, number> = {
    nim: 100,
    openrouter: 95,
    hf: 92,
    deepseek: 90,
    sambanova: 88,
    zai: 86,
    gemini: 84,
    mistral: 82,
    ai21: 80,
    cerebras: 70,
    groq: 60,
  }

  const scored = await Promise.all(
    finalMembers.map(async (m) => {
      const h = await getModelHealth(m.provider, m.model)

      const providerScore = PROVIDER_PRIORITY[m.provider] ?? 50
      const healthScore = h.okRate * 100
      const latencyScore = Math.max(0, 100 - (h.p50LatencyMs / 50))

      const score =
        providerScore * 0.50 +
        healthScore * 0.35 +
        latencyScore * 0.15

      return { m, score }
    }),
  )

  scored.sort((a, b) => b.score - a.score)
  const rankedMembers = scored.map((s) => s.m)

  // Keep the original first member if everything got pruned, so we can fail
  // visibly rather than silently changing the answer's character.
  const safeMembers = rankedMembers.length > 0 ? rankedMembers : [team.members[0]]

  // Judge fallback: Gemini > Groq > first member.
  let judge = team.judge
  if (judge !== 'cohere_rerank' && (!avail.has(judge.provider) || !(await isHealthy(judge.provider, judge.model)))) {
    judge = avail.has('gemini')
      ? { provider: 'gemini', model: 'gemini-2.5-flash-lite' }
      : safeMembers[0]
  }
  if (judge === 'cohere_rerank' && !env.cohereApiKey) {
    judge = avail.has('gemini')
      ? { provider: 'gemini', model: 'gemini-2.5-flash-lite' }
      : safeMembers[0]
  }

  // Synth fallback: Gemini > null.
  let synth = team.synthesizer
  if (synth && (!avail.has(synth.provider) || !(await isHealthy(synth.provider, synth.model)))) {
    synth = avail.has('gemini')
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

/** Run a list of async tasks with limited concurrency, but stop early once
 *  we have collected `needed` successful results. Returns the settled results
 *  for all tasks that either succeeded or failed (but the array length may
 *  be less than tasks.length if we stopped early). */
async function firstNSuccessful<T>(
  tasks: (() => Promise<T>)[],
  needed: number,
  concurrency: number
): Promise<{ status: 'fulfilled'; value: T }[]> {
  if (needed <= 0) return []
  const results: { status: 'fulfilled'; value: T }[] = []
  let index = 0
  let done = false
  const runners: Promise<void>[] = []

  const runNext = async () => {
    while (!done && index < tasks.length) {
      const i = index++
      try {
        const value = await tasks[i]()
        if (!done) {
          results.push({ status: 'fulfilled', value })
          if (results.length >= needed) {
            done = true
            return
          }
        }
      } catch {
        // ignore failures, continue to next task
      }
    }
  }

  for (let i = 0; i < concurrency; i++) runners.push(runNext())
  await Promise.all(runners)
  return results
}

/** Extract JSON from a string that may be wrapped in markdown fences or have extra text. */
function extractJson(text: string): string {
  // Try to find a JSON block inside triple backticks
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch) {
    const candidate = fenceMatch[1].trim()
    if ((candidate.startsWith('{') && candidate.endsWith('}')) ||
        (candidate.startsWith('[') && candidate.endsWith(']'))) {
      return candidate
    }
  }
  // Otherwise find the first '{' to the last '}'
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1)
  }
  return text
}

export async function runCouncil(messages: ChatMessage[], decision: RouteDecision): Promise<CouncilResult> {
  const rawTeam = COUNCIL_REGISTRY[decision.workflow][decision.mode]

  // ── Image-gen pre-injection ─────────────────────────────────
  // Detect image-generation intent in the last user message BEFORE the model
  // sees the conversation. If matched: call generateImage(), then prepend a
  // system message with the real image URL so the model can reference it.
  // This runs for any workflow (router may pick 'creative' or 'chat').
  const lastUserRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
  const lastUserText = typeof lastUserRaw === 'string' ? lastUserRaw : ''

  if (IMAGE_GEN_RE.test(lastUserText)) {
    const stream = (async function* (): AsyncGenerator<string, CouncilStats, void> {
      yield 'Achillees is a text-to-text model and cannot generate images.'
      return {
        totalInputTokens: 0,
        totalOutputTokens: 0,
        perMember: [],
        judgeUsed: 'none',
        synthesizerUsed: null,
        totalLatencyMs: 0,
      }
    })()

    return {
      stream,
      decisionEcho: { ...decision },
      team: rawTeam,
    }
  }

  const messagesWithImage = messages

  // ── Web-search gate: evaluate ONCE, before any model calls ───────────────
  // needsWebSearch() is a high-precision classifier. Its result controls:
  //   • Whether the research pre-injection at stream start fires.
  //   • Whether refineWithSearch() actually fetches (healthy path: blocked).
  //   • Whether premiumSearchFallback uses real search data (error path: always
  //     fetches regardless, because the model itself is down).
  const searchAllowed = needsWebSearch(lastUserText)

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

  // Log the final team composition for debugging
  console.log(`Council team (${decision.workflow}/${decision.mode}):`, team.members.map(m => `${m.provider}:${m.model}`).join(', '))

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
          timeoutMs: (m.provider === 'nim' ? 10000 : timeoutForProvider(m.provider, decision.mode, decision.workflow)),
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
    let lastGoodDraft: {text: string ; provider : ProviderId ; model : string ; inputTokens : number ; outputTokens : number } | null = null;

    // ── Pre-injection: web search context for research OR user-triggered search ──
    // Fires only when needsWebSearch() approved it (searchAllowed=true).
    // This keeps healthy-model responses free of unnecessary external context.
    let activeMessages = safeMessages;
    if (searchAllowed && (decision.workflow === 'research' || true) && (decision.mode === 'balanced' || decision.mode === 'max')) {
      const searchContext = await webSearch(lastUserText);
      if (searchContext) {
        activeMessages = [
          { role: 'system', content: `Live web search results for this query:\n\n${searchContext}\n\nUse these to ground your answer in current, accurate information.` },
          ...safeMessages,
        ];
      }
    }

    // ── SINGLE-SHOT PATH (#1: kill the council for most prompts) ──
    // Used for fast mode AND for balanced mode in arenas where diversity
    // doesn't actually help (chat, creative, short_code, translation, etc).
    // Result: faster, cheaper, and the answer keeps the original model's
    // voice instead of being averaged into mush by a judge+synth.
    if (!shouldFanOut(decision.workflow, decision.mode) && team.members.length >= 1) {
      const m = team.members[0]
      // FIX: Ensure worker messages have string content – use sanitized messages
      const rawWorkerMsgs = withPersona(activeMessages, decision.workflow, 'worker')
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
        const MAX_ATTEMPTS = 5 // increased from 3 to 5
        retry: while (attempts < MAX_ATTEMPTS) {
          attempts++
          const gen = streamChat(currentMember.provider, currentMember.model, workerMsgs, {
            temperature: 0.4,
            maxTokens: workerMax,
            timeoutMs: (currentMember.provider === 'nim' ? 10000 : timeoutForProvider(currentMember.provider, decision.mode, decision.workflow)),
          })
          let tokensOut = 0
          let preambleBuf = ''
          let preambleFlushed = false
          const PREAMBLE_WINDOW = 400
          let res: IteratorResult<string, { inputTokens: number; outputTokens: number }>
          let anyYielded = false
          try {
            while (!(res = await gen.next()).done) {
              anyYielded = true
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
            // Record failure
            perMember.push({
              provider: currentMember.provider, model: currentMember.model, ok: false,
              latencyMs: Date.now() - started, tokensOut: 0,
              error: (e?.message ?? String(e)).slice(0, 140),
            })
            if (anyYielded) {
              // Graceful fallback instead of throwing
              if (lastGoodDraft) {
                const draft = lastGoodDraft as any;
                const text = cleanAnswer(draft.text)
                const CHUNK = 220
                for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
                return {
                  totalInputTokens: draft.inputTokens, totalOutputTokens: draft.outputTokens,
                  perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
                }
              }
              yield "\n\nResponse interrupted. Continuing...\n\n"
              // All alternates exhausted AND mid-stream: use premium search fallback.
              const emergency = await premiumSearchFallback(lastUserText, workerMsgs, decision.workflow, workerMax)
              yield emergency
              return {
                totalInputTokens, totalOutputTokens, perMember,
                judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
              }
            }
            // If we have a fallback from previous attempts, use it.
            if (lastGoodDraft) {
              const draft = lastGoodDraft as any;
              // Yield the saved draft
              const text = cleanAnswer(draft.text)
              const CHUNK = 220
              for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
              return {
                totalInputTokens: draft.inputTokens, totalOutputTokens: draft.outputTokens,
                perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
              }
            }
            // Use NIM fallback map before generic nextAlternateFor
            let alt: CouncilMember | null = null
            if (currentMember.provider === 'nim') {
              alt = getNimFallback(currentMember.model, tried)
            }
            if (!alt) alt = nextAlternateFor(currentMember.provider, currentMember.model, tried)
            if (!alt) {
              // No more alternates: trigger the full error-path premium pipeline.
              // Flow: web search → refined draft → premium polish layer → answer.
              // Web search is ALWAYS used here because the model is provably down —
              // it is our only source of fresh context regardless of needsWebSearch().
              const fallbackAnswer = await premiumSearchFallback(lastUserText, workerMsgs, decision.workflow, workerMax)
              const CHUNK = 220
              for (let i = 0; i < fallbackAnswer.length; i += CHUNK) yield fallbackAnswer.slice(i, i + CHUNK)
              return {
                totalInputTokens, totalOutputTokens, perMember,
                judgeUsed: 'none', synthesizerUsed: 'premium-search-fallback', totalLatencyMs: Date.now() - started,
              }
            }
            tried.add(`${alt.provider}/${alt.model}`)
            currentMember = alt
            continue retry
          }
        }
        // If we exhausted attempts but never threw, maybe we have a fallback.
        if (lastGoodDraft) {
          const draft = lastGoodDraft as any;
          const text = cleanAnswer(draft.text)
          const CHUNK = 220
          for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
          return {
            totalInputTokens: draft.inputTokens, totalOutputTokens: draft.outputTokens,
            perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
          }
        }
        // Everything failed → premium search + refine + polish fallback
        const emergency = await premiumSearchFallback(lastUserText, workerMsgs, decision.workflow, workerMax)
        const CHUNK = 220
        for (let i = 0; i < emergency.length; i += CHUNK) yield emergency.slice(i, i + CHUNK)
        return {
          totalInputTokens, totalOutputTokens, perMember,
          judgeUsed: 'none', synthesizerUsed: 'premium-search-fallback', totalLatencyMs: Date.now() - started,
        }
      }

      // ── #4: POLISH PASS ──────────────────────────────────────────
      // 1. Get the draft from the strongest worker in this arena.
      // 2. Hand it to the synthesizer model with the 'polish' role prompt:
      //    "rewrite this into the final answer — strip preamble, tighten,
      //    fix Markdown, keep substance." This is what makes the output
      //    *feel* premium without paying for a flagship base model.
      let draftCall: CallResult
      try {
        draftCall = await callChat(m.provider, m.model, workerMsgs, {
          temperature: 0.6,
          maxTokens: workerMax,
          timeoutMs: (m.provider === 'nim' ? 10000 : timeoutForProvider(m.provider, decision.mode, decision.workflow)),
        })
      } catch (e) {
        // If draft fails, try fallback if we have one
        if (lastGoodDraft) {
          const draft = lastGoodDraft as any;
          const text = cleanAnswer(draft.text)
          const CHUNK = 220
          for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
          return {
            totalInputTokens: draft.inputTokens, totalOutputTokens: draft.outputTokens,
            perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
          }
        }
        // Emergency fallback with full premium pipeline
        const fallbackAnswer = await premiumSearchFallback(lastUserText, workerMsgs, decision.workflow, workerMax)
        const CHUNK = 220
        for (let i = 0; i < fallbackAnswer.length; i += CHUNK) yield fallbackAnswer.slice(i, i + CHUNK)
        return {
          totalInputTokens, totalOutputTokens, perMember,
          judgeUsed: 'none', synthesizerUsed: 'premium-search-fallback', totalLatencyMs: Date.now() - started,
        }
      }
      perMember.push({
        provider: m.provider, model: m.model, ok: true,
        latencyMs: draftCall.latencyMs, tokensOut: draftCall.outputTokens,
      })
      totalInputTokens += draftCall.inputTokens
      totalOutputTokens += draftCall.outputTokens
      // Save this draft as a fallback in case polish fails
      lastGoodDraft = {
        text: draftCall.text,
        provider: m.provider,
        model: m.model,
        inputTokens: draftCall.inputTokens,
        outputTokens: draftCall.outputTokens,
      }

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
        timeoutMs: (polisher.provider === 'nim' ? 10000 : 60_000),
      })
      let polishOut = 0
      // Same preamble-strip dance for the polish stream — sometimes the
      // polisher itself opens with "Here is the polished answer:".
      let pBuf = ''
      let pFlushed = false
      // Polish-pass fallback: if the polisher 429s or otherwise dies before
      // emitting anything, gracefully stream the cleaned draft instead.
      let pRes: IteratorResult<string, { inputTokens: number; outputTokens: number }>
      let polishFailed = false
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
        polishFailed = true
        // Polisher failed mid-stream → fall back to the cleaned worker draft.
        const cleanedDraft = cleanAnswer(draftCall.text)
        if (!pFlushed) {
          const CHUNK = 220
          for (let i = 0; i < cleanedDraft.length; i += CHUNK) yield cleanedDraft.slice(i, i + CHUNK)
        } else if (draftFences.length > 0) {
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
      // Even if polish failed, we still have a valid response (the draft was streamed)
      if (polishFailed && !pFlushed && lastGoodDraft) {
        // In case nothing was streamed (rare), we already handled above.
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
    const rawWorkerMsgs = withPersona(activeMessages, decision.workflow, 'worker')
    const workerMsgs = rawWorkerMsgs.map((msg: any) => ({
      ...msg,
      content: typeof msg.content === 'string' ? msg.content : '',
    }))
    // Determine how many successful drafts we need (3 for max, 2 for balanced, but research forces 3)
    let neededSuccesses = decision.mode === 'max' ? 3 : 2;
    if (decision.workflow === 'research' && decision.mode === 'balanced') {
      neededSuccesses = 3; // Force 3 successful drafts for research quality
    }
    const tasks = team.members.map((m) => async () => {
      const timeout = (m.provider === 'nim' ? 10000 : timeoutForProvider(m.provider, decision.mode, decision.workflow))
      return callChat(m.provider, m.model, workerMsgs, {
        temperature: 0.65,
        maxTokens: maxTokensFor(decision.workflow, decision.mode),
        timeoutMs: timeout,
      })
    })
    const successfulWithIndices = await (async () => {
      if (neededSuccesses <= 0) return []
      const results: { index: number; value: CallResult }[] = []
      let nextIndex = 0
      let done = false
      const runners: Promise<void>[] = []

      const runNext = async () => {
        while (!done && nextIndex < tasks.length) {
          const i = nextIndex++
          try {
            const value = await tasks[i]()
            if (!done) {
              results.push({ index: i, value })
              // Save as fallback
              lastGoodDraft = {
                text: value.text,
                provider: team.members[i].provider,
                model: team.members[i].model,
                inputTokens: value.inputTokens,
                outputTokens: value.outputTokens,
              }
              if (results.length >= neededSuccesses) {
                done = true
                return
              }
            }
          } catch {
            // ignore
          }
        }
      }

      for (let i = 0; i < 4; i++) runners.push(runNext())
      await Promise.all(runners)
      return results
    })()
    const drafts: { member: CouncilMember; result: CallResult }[] = []
    const perMemberMap: Record<number, { provider: ProviderId; model: string; ok: boolean; latencyMs: number; tokensOut: number; error?: string }> = {}
    for (const { index, value } of successfulWithIndices) {
      const m = team.members[index]
      drafts.push({ member: m, result: value })
      perMemberMap[index] = {
        provider: m.provider, model: m.model, ok: true,
        latencyMs: value.latencyMs, tokensOut: value.outputTokens,
      }
      totalInputTokens += value.inputTokens
      totalOutputTokens += value.outputTokens
    }
    // For indices not in successfulWithIndices, they either failed or never started – we can skip or mark as error
    for (let i = 0; i < team.members.length; i++) {
      if (!perMemberMap[i]) {
        perMember.push({
          provider: team.members[i].provider, model: team.members[i].model, ok: false,
          latencyMs: timeoutForProvider(team.members[i].provider, decision.mode, decision.workflow), tokensOut: 0,
          error: 'skipped or failed',
        })
      } else {
        perMember.push(perMemberMap[i])
      }
    }

    if (drafts.length === 0) {
      // If no successful drafts but we have a fallback from earlier attempts, use it
      if (lastGoodDraft) {
        const draft = lastGoodDraft as any;
        const text = cleanAnswer(draft.text)
        const CHUNK = 220
        for (let i = 0; i < text.length; i += CHUNK) yield text.slice(i, i + CHUNK)
        return {
          totalInputTokens: draft.inputTokens, totalOutputTokens: draft.outputTokens,
          perMember, judgeUsed: 'none', synthesizerUsed: null, totalLatencyMs: Date.now() - started,
          allMembersFailed: false,
        }
      }
      // All council members failed → premium search + refine + polish fallback
      const councilFanoutMax = maxTokensFor(decision.workflow, decision.mode)
      const councilFallback = await premiumSearchFallback(lastUserText, safeMessages, decision.workflow, councilFanoutMax)
      const CHUNK = 220
      for (let i = 0; i < councilFallback.length; i += CHUNK) yield councilFallback.slice(i, i + CHUNK)
      return {
        totalInputTokens, totalOutputTokens, perMember,
        judgeUsed: 'none', synthesizerUsed: 'premium-search-fallback', totalLatencyMs: Date.now() - started,
        allMembersFailed: true,
      }
    }

    // ── Judge: pick best draft (or rerank top 3 for synthesis) ────
    let topDrafts: typeof drafts = drafts
    let judgeUsed = 'none'
    let confidenceScore = 0; // for confidence-based synthesis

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
              `\n\nYou will receive a question and ${drafts.length} candidate answers. Return STRICT JSON: {"ranking":[<indices 0..N-1 best→worst>],"confidence":<0.0-1.0>,"reason":"<one short sentence>"}. Do not echo the answers, only the JSON.`,
          },
          {
            role: 'user',
            content: `Question:\n${lastUser}\n\nAnswers:\n${drafts
              .map((d, i) => `--- Answer ${i} ---\n${cleanAnswer(d.result.text)}`)
              .join('\n\n')}`,
          },
        ]
        const timeout = (j.provider === 'nim' ? 10000 : 12_000)
        const verdict = await callChat(j.provider, j.model, judgePrompt, {
          temperature: 0, maxTokens: 200, timeoutMs: timeout,
          extra: supportsJsonMode(j.provider, j.model)
            ? { response_format: { type: 'json_object' } }
            : {},
        })
        const cleanedJson = extractJson(verdict.text)
        const parsed = JSON.parse(cleanedJson)
        const ranking: number[] = Array.isArray(parsed.ranking) ? parsed.ranking : []
        const ordered = ranking.map((i) => drafts[i]).filter(Boolean)
        if (ordered.length > 0) topDrafts = ordered.slice(0, Math.min(3, ordered.length))
        judgeUsed = `${j.provider}/${j.model}`
        confidenceScore = typeof parsed.confidence === 'number' ? parsed.confidence : 0;
        totalInputTokens += verdict.inputTokens
        totalOutputTokens += verdict.outputTokens
      } catch {
        // Judge failed → keep all drafts, synthesize/pick first.
      }
    }

    // ── Output stage ────────────────────────────────────────────
    // Balanced (no synth): stream the top draft verbatim, chunked.
    // Max (with synth): synthesize top 2-3 drafts and stream the merged answer.
    // If confidence > 0.9 and not max mode, skip synthesis even if synthesizer exists.
    if (!team.synthesizer || (confidenceScore > 0.9 && decision.mode !== 'max')) {
      const winner = topDrafts[0]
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
      timeoutMs: (s.provider === 'nim' ? 10000 : 45_000),
    })
    let res: IteratorResult<string, { inputTokens: number; outputTokens: number }>
    let sBuf = ''
    let sFlushed = false
    let synthFailed = false
    try {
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
    } catch (e: any) {
      synthFailed = true
      // If synth fails, fall back to the best draft (topDrafts[0])
      const fallbackText = cleanAnswer(topDrafts[0].result.text)
      const CHUNK = 220
      for (let i = 0; i < fallbackText.length; i += CHUNK) yield fallbackText.slice(i, i + CHUNK)
      logEvent({
        kind: 'workflow_complete',
        workflow: decision.workflow, mode: decision.mode, ok: true,
        latencyMs: Date.now() - started, tokensIn: 0, tokensOut: 0,
        errorClass: 'capacity',
        errorMsg: `synth fallback: ${e?.message?.slice(0, 120) ?? 'unknown'}`,
      })
    }

    return {
      totalInputTokens, totalOutputTokens, perMember,
      judgeUsed, synthesizerUsed: synthFailed ? null : `${s.provider}/${s.model}`,
      totalLatencyMs: Date.now() - started,
    }
  })()

  // lastUserText is already computed at the top of runCouncil (before vision branch).
  return { stream: withCodeExecution(stream, lastUserText, decision.workflow), decisionEcho: { ...decision }, team }
}
