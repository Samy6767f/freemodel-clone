// Unified provider client for the council.
//
// 10 of 11 providers speak OpenAI-compatible /v1/chat/completions, so one
// adapter handles them all — we just swap baseUrl + apiKey. Cohere is native
// (used only for Rerank in council.ts, no chat completion here).
//
// callChat() returns a uniform shape so council.ts doesn't care which provider
// answered. streamChat() yields token chunks for the synthesizer pass.

import { env } from './env'
import { resolveModel } from './model-aliases'
import { logEvent, classifyError } from './telemetry'

export type ProviderId =
  | 'groq' | 'cerebras' | 'nim' | 'openrouter' | 'gemini'
  | 'mistral' | 'sambanova' | 'zai' | 'ai21' | 'hf'
  | 'deepseek' | 'xai' | 'cloudflare'

type ProviderConfig = {
  baseUrl: string
  apiKey: () => string
  /** Some providers want the model id prefixed (e.g. nothing) or formatted. */
  formatModel?: (m: string) => string
  /** OpenAI-compat shim path differs on Gemini. */
  chatPath?: string
}

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: () => env.groqApiKey,
  },
  cerebras: {
    baseUrl: 'https://api.cerebras.ai/v1',
    apiKey: () => env.cerebrasApiKey,
  },
  nim: {
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: () => env.nvidiaApiKey,
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: () => env.openrouterApiKey,
  },
  gemini: {
    // Google's OpenAI-compatible endpoint.
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: () => env.geminiApiKey,
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    apiKey: () => env.mistralApiKey,
  },
  sambanova: {
    baseUrl: 'https://api.sambanova.ai/v1',
    apiKey: () => env.sambanovaApiKey,
  },
  zai: {
    // Z.ai (Zhipu) OpenAI-compat endpoint.
    baseUrl: 'https://api.z.ai/api/paas/v4',
    apiKey: () => env.zaiApiKey,
  },
  ai21: {
    baseUrl: 'https://api.ai21.com/studio/v1',
    apiKey: () => env.ai21ApiKey,
  },
  hf: {
    // HuggingFace Inference Router (fallback meta-gateway).
    baseUrl: 'https://router.huggingface.co/v1',
    apiKey: () => env.hfApiKey,
  },
  deepseek: {
    // DeepSeek API direct — OpenAI-compatible. Free credits at signup.
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: () => env.deepseekApiKey,
  },
  xai: {
    // xAI / Grok — OpenAI-compatible. Models: grok-2-latest, grok-3-mini.
    baseUrl: 'https://api.x.ai/v1',
    apiKey: () => env.xaiApiKey,
  },
  cloudflare: {
    // Cloudflare Workers AI — OpenAI-compat at /ai/v1. The account ID is
    // embedded in the URL, so we compute the baseUrl from env at call time.
    // Free tier ≈ 10k neurons/day. Models: @cf/meta/llama-3.3-70b-instruct-fp8-fast etc.
    baseUrl: env.cloudflareAccountId
      ? `https://api.cloudflare.com/client/v4/accounts/${env.cloudflareAccountId}/ai/v1`
      : 'https://api.cloudflare.com/client/v4/accounts/UNSET/ai/v1',
    apiKey: () => env.cloudflareApiKey,
  },
}

/** A single part in a multimodal message (OpenAI-compatible format). */
export type MessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | MessageContentPart[]
  name?: string
}

export type CallOpts = {
  temperature?: number
  maxTokens?: number
  /** Hard wall in ms; aborts the fetch on overrun. */
  timeoutMs?: number
  /** Pass-through extra params (response_format, tools, etc.). */
  extra?: Record<string, unknown>
}

export type CallResult = {
  text: string
  inputTokens: number
  outputTokens: number
  latencyMs: number
  provider: ProviderId
  model: string
  finishReason: string | null
}

/** Single non-streaming chat call. Throws on HTTP error / timeout. */
export async function callChat(
  provider: ProviderId,
  model: string,
  messages: ChatMessage[],
  opts: CallOpts = {},
): Promise<CallResult> {
  const cfg = PROVIDERS[provider]
  if (!cfg) throw new Error(`Unknown provider: ${provider}`)
  const key = cfg.apiKey()
  if (!key) throw new Error(`Provider ${provider} has no API key set.`)

  const started = Date.now()
  const ctrl = new AbortController()
  const timeoutMs = opts.timeoutMs ?? 30_000
  const tid = setTimeout(() => ctrl.abort(), timeoutMs)

  // Apply legacy alias map — `nim:deepseek-ai/deepseek-r1` becomes v4-pro etc.
  const effectiveModel = resolveModel(provider, model)

  const body: Record<string, unknown> = {
    model: cfg.formatModel ? cfg.formatModel(effectiveModel) : effectiveModel,
    messages,
    stream: false,
    ...(opts.temperature != null && { temperature: opts.temperature }),
    ...(opts.maxTokens != null && { max_tokens: opts.maxTokens }),
    ...(opts.extra ?? {}),
  }

  try {
    const r = await fetch(`${cfg.baseUrl}${cfg.chatPath ?? '/chat/completions'}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    const json: any = await r.json().catch(() => ({}))
    if (!r.ok) {
      const msg = json?.error?.message ?? json?.message ?? `HTTP ${r.status}`
      throw new Error(`[${provider}/${model}] ${msg}`)
    }
    const choice = json?.choices?.[0]
    const result = {
      text: choice?.message?.content ?? '',
      inputTokens: Number(json?.usage?.prompt_tokens ?? 0) || 0,
      outputTokens: Number(json?.usage?.completion_tokens ?? 0) || 0,
      latencyMs: Date.now() - started,
      provider,
      model,
      finishReason: choice?.finish_reason ?? null,
    }
    logEvent({
      kind: 'member_call',
      provider, model,
      ok: true,
      latencyMs: result.latencyMs,
      tokensIn: result.inputTokens,
      tokensOut: result.outputTokens,
    })
    return result
  } catch (e: any) {
    const msg = e?.message ?? String(e)
    const aborted = e?.name === 'AbortError' || msg.includes('aborted')
    logEvent({
      kind: 'member_call',
      provider, model,
      ok: false,
      latencyMs: Date.now() - started,
      errorClass: aborted ? 'timeout' : classifyError(msg),
      errorMsg: msg,
    })
    throw e
  } finally {
    clearTimeout(tid)
  }
}

/** Streaming chat — yields raw delta text chunks. Used by the synthesizer
 *  pass so the user sees tokens flowing as they're generated. */
export async function* streamChat(
  provider: ProviderId,
  model: string,
  messages: ChatMessage[],
  opts: CallOpts = {},
): AsyncGenerator<string, { inputTokens: number; outputTokens: number }, void> {
  const cfg = PROVIDERS[provider]
  if (!cfg) throw new Error(`Unknown provider: ${provider}`)
  const key = cfg.apiKey()
  if (!key) throw new Error(`Provider ${provider} has no API key.`)

  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000)
  const started = Date.now()

  const effectiveModel = resolveModel(provider, model)

  let r: Response
  try {
    r = await fetch(`${cfg.baseUrl}${cfg.chatPath ?? '/chat/completions'}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.formatModel ? cfg.formatModel(effectiveModel) : effectiveModel,
        messages,
        stream: true,
        ...(opts.temperature != null && { temperature: opts.temperature }),
        ...(opts.maxTokens != null && { max_tokens: opts.maxTokens }),
        ...(opts.extra ?? {}),
      }),
      signal: ctrl.signal,
    })
  } catch (e: any) {
    clearTimeout(tid)
    const msg = e?.message ?? String(e)
    logEvent({
      kind: 'synth_call', provider, model, ok: false,
      latencyMs: Date.now() - started,
      errorClass: classifyError(msg), errorMsg: msg,
    })
    throw e
  }

  if (!r.ok || !r.body) {
    clearTimeout(tid)
    const errBody = await r.text().catch(() => '')
    const msg = `[${provider}/${model}] stream HTTP ${r.status}: ${errBody.slice(0, 200)}`
    logEvent({
      kind: 'synth_call', provider, model, ok: false,
      latencyMs: Date.now() - started,
      errorClass: classifyError(msg), errorMsg: msg,
    })
    throw new Error(msg)
  }

  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let inputTokens = 0
  let outputTokens = 0

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') {
          logEvent({
            kind: 'synth_call', provider, model, ok: true,
            latencyMs: Date.now() - started,
            tokensIn: inputTokens, tokensOut: outputTokens,
          })
          return { inputTokens, outputTokens }
        }
        try {
          const obj = JSON.parse(data)
          const delta = obj?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) yield delta
          if (obj?.usage) {
            inputTokens = Number(obj.usage.prompt_tokens ?? inputTokens) || inputTokens
            outputTokens = Number(obj.usage.completion_tokens ?? outputTokens) || outputTokens
          }
        } catch { /* tolerate pings / partial JSON */ }
      }
    }
    // Stream ended without [DONE] — still count it as success.
    logEvent({
      kind: 'synth_call', provider, model, ok: true,
      latencyMs: Date.now() - started,
      tokensIn: inputTokens, tokensOut: outputTokens,
    })
    return { inputTokens, outputTokens }
  } catch (e: any) {
    const msg = e?.message ?? String(e)
    const aborted = e?.name === 'AbortError' || msg.includes('aborted')
    logEvent({
      kind: 'synth_call', provider, model, ok: false,
      latencyMs: Date.now() - started,
      errorClass: aborted ? 'timeout' : classifyError(msg),
      errorMsg: msg,
    })
    // Surface a friendlier error so the council error message doesn't say
    // "This operation was aborted" (DOM-leak). Caller's circuit-breaker /
    // rotation only needs to see "timed out".
    if (aborted) throw new Error(`[${provider}/${model}] timed out`)
    throw e
  } finally {
    clearTimeout(tid)
    try { reader.releaseLock() } catch { /* ignore */ }
  }
}

/** Which providers have a configured key right now. The router/council use
 *  this to skip dead providers instead of erroring. */
export function availableProviders(): Set<ProviderId> {
  const out = new Set<ProviderId>()
  for (const id of Object.keys(PROVIDERS) as ProviderId[]) {
    try { if (PROVIDERS[id].apiKey()) out.add(id) } catch { /* missing */ }
  }
  return out
}

/** Cohere Rerank v3.5 — used only by the council in "max" mode for hard
 *  workflows (deep reasoning, big code, math). Returns indices sorted by
 *  relevance. Native API, not OpenAI-compatible. */
export async function cohereRerank(
  query: string,
  documents: string[],
  topN = 3,
): Promise<{ index: number; score: number }[]> {
  const key = env.cohereApiKey
  if (!key) throw new Error('COHERE_API_KEY not set')
  const r = await fetch('https://api.cohere.com/v2/rerank', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'rerank-v3.5',
      query,
      documents,
      top_n: Math.min(topN, documents.length),
    }),
  })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Cohere rerank failed: ${j?.message ?? r.status}`)
  return (j.results ?? []).map((x: any) => ({
    index: Number(x.index),
    score: Number(x.relevance_score),
  }))
}
