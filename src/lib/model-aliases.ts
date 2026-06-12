// Model alias table — single source of truth for "this id was deprecated,
// route it to that one instead". Applied inside providers.ts:callChat() right
// before the upstream fetch.
//
// When a provider emails you that a model is going away (NIM weekly rotation,
// SambaNova cutovers, OpenRouter delistings), add a row here instead of
// search-and-replacing across council.ts.
//
// Format: `provider/oldModel` → `newModel`
// (only the model part is rewritten — provider stays the same)
//
// Verified against catalog probes, June 2026.

export const MODEL_ALIASES: Record<string, string> = {
  // ── SambaNova: V3.2 quietly being routed to V3.1; full April cutover. ──
  'sambanova/DeepSeek-V3.2':                    'DeepSeek-V3.1',
  'sambanova/DeepSeek-V3.1-Terminus':           'DeepSeek-V3.1',
  'sambanova/DeepSeek-V3-0324':                 'DeepSeek-V3.1',
  'sambanova/DeepSeek-R1-0528':                 'DeepSeek-V3.1',
  'sambanova/DeepSeek-R1':                      'DeepSeek-V3.1',
  'sambanova/Llama-3.1-8B':                     'Meta-Llama-3.3-70B-Instruct',
  'sambanova/Llama-3.3-Swallow':                'Meta-Llama-3.3-70B-Instruct',
  'sambanova/Qwen3-235B':                       'MiniMax-M2.7',
  'sambanova/Qwen3-32B':                        'MiniMax-M2.7',
  // ── NIM (legacy aliases) ────────────────────────────────────
  'nim/deepseek-ai/deepseek-r1':                'deepseek-ai/deepseek-v4-pro',
  'nim/deepseek-ai/deepseek-v3.2':              'deepseek-ai/deepseek-v4-flash',
  'nim/minimaxai/minimax-m2':                   'minimaxai/minimax-m2.7',
  'nim/nvidia/nemotron-nano-2-vl':              'nvidia/nemotron-nano-12b-v2-vl',
  'nim/qwen/qwen3-235b-a22b':                   'qwen/qwen3.5-397b-a17b',
  // ── Groq (decommissions) ────────────────────────────────────
  'groq/qwen-qwq-32b':                          'qwen/qwen3-32b',
  'groq/qwen3-32b':                             'qwen/qwen3-32b',
  // ── OpenRouter (free-variant delistings) ────────────────────
  'openrouter/moonshotai/kimi-k2:free':         'moonshotai/kimi-k2.6:free',
  'openrouter/meta-llama/llama-4-maverick:free':'meta-llama/llama-3.3-70b-instruct:free',
  'openrouter/meta-llama/llama-4-scout:free':   'meta-llama/llama-3.3-70b-instruct:free',
  'openrouter/qwen/qwen3-235b-a22b:free':       'qwen/qwen3-next-80b-a3b-instruct:free',
  'openrouter/nousresearch/hermes-3-llama-3.1-405b': 'nousresearch/hermes-3-llama-3.1-405b:free',
}

/** Resolve a (provider, model) through the alias table. Returns the canonical
 *  current model id for upstream calls. */
export function resolveModel(provider: string, model: string): string {
  const key = `${provider}/${model}`
  return MODEL_ALIASES[key] ?? model
}
