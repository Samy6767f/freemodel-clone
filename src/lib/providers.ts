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
  baseUrl: string | (() => string)   // can be dynamic (Cloudflare)
  apiKey: () => string
  /** Some providers want the model id prefixed (e.g. nothing) or formatted. */
  formatModel?: (m: string) => string
  /** OpenAI-compat shim path differs on Gemini. */
  chatPath?: string
  /** Additional headers for this provider (e.g. OpenRouter). */
  extraHeaders?: Record<string, string>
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
    extraHeaders: {
      'HTTP-Referer': 'https://achillees.app',
      'X-Title': 'Achillees',
    },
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
    // embedded in the URL, so we compute the baseUrl dynamically.
    baseUrl: () => {
      if (!env.cloudflareAccountId) return 'https://api.cloudflare.com/client/v4/accounts/UNSET/ai/v1'
      return `https://api.cloudflare.com/client/v4/accounts/${env.cloudflareAccountId}/ai/v1`
    },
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

function isRetryableError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  const lower = msg.toLowerCase()
  return /429|rate limit|503|timeout|aborted|network|fetch failed|econnrefused|econnreset|socket hang up/i.test(lower)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function resolveBaseUrl(cfg: ProviderConfig): string {
  return typeof cfg.baseUrl === 'function' ? cfg.baseUrl() : cfg.baseUrl
}

/** Single non-streaming chat call with retry logic. Throws on HTTP error / timeout. */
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

  const maxRetries = 3
  let lastError: Error | undefined
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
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
      const baseUrl = resolveBaseUrl(cfg)
      const r = await fetch(`${baseUrl}${cfg.chatPath ?? '/chat/completions'}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          ...(cfg.extraHeaders ?? {}),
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
      const isRetry = isRetryableError(e) && attempt < maxRetries
      logEvent({
        kind: 'member_call',
        provider, model,
        ok: false,
        latencyMs: Date.now() - started,
        errorClass: aborted ? 'timeout' : classifyError(msg),
        errorMsg: msg,
      })
      lastError = e
      if (!isRetry) throw e
      await sleep(1000 * attempt) // exponential backoff: 1s, 2s, 3s
    } finally {
      clearTimeout(tid)
    }
  }
  throw lastError ?? new Error(`[${provider}/${model}] all retries failed`)
}

/** Streaming chat — yields raw delta text chunks. Used by the synthesizer
 *  pass so the user sees tokens flowing as they're generated.
 *  Includes retry logic only for the initial fetch (no retry after partial stream). */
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

  const maxRetries = 3
  let lastError: Error | undefined
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const started = Date.now()
    const ctrl = new AbortController()
    const tid = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000)

    const effectiveModel = resolveModel(provider, model)

    let r: Response
    try {
      const baseUrl = resolveBaseUrl(cfg)
      r = await fetch(`${baseUrl}${cfg.chatPath ?? '/chat/completions'}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          ...(cfg.extraHeaders ?? {}),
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
      const isRetry = isRetryableError(e) && attempt < maxRetries
      logEvent({
        kind: 'synth_call', provider, model, ok: false,
        latencyMs: Date.now() - started,
        errorClass: classifyError(msg), errorMsg: msg,
      })
      lastError = e
      if (!isRetry) throw e
      await sleep(1000 * attempt)
      continue
    }

    if (!r.ok || !r.body) {
      clearTimeout(tid)
      const errBody = await r.text().catch(() => '')
      const msg = `[${provider}/${model}] stream HTTP ${r.status}: ${errBody.slice(0, 200)}`
      const isRetry = (r.status === 429 || r.status === 503) && attempt < maxRetries
      logEvent({
        kind: 'synth_call', provider, model, ok: false,
        latencyMs: Date.now() - started,
        errorClass: classifyError(msg), errorMsg: msg,
      })
      if (!isRetry) throw new Error(msg)
      await sleep(1000 * attempt)
      continue
    }

    // Successful fetch – start streaming, no more retries
    const reader = r.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let inputTokens = 0
    let outputTokens = 0

    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        // SSE events are separated by \n\n (double newline)
        const events = buffer.split('\n\n')
        // Keep the last incomplete event in buffer
        buffer = events.pop() ?? ''

        for (const event of events) {
          const lines = event.split('\n')
          let dataLine = ''
          for (const line of lines) {
            if (line.startsWith('data:')) {
              dataLine = line.slice(5).trim()
              break
            }
          }
          if (!dataLine) continue
          if (dataLine === '[DONE]') {
            logEvent({
              kind: 'synth_call', provider, model, ok: true,
              latencyMs: Date.now() - started,
              tokensIn: inputTokens, tokensOut: outputTokens,
            })
            return { inputTokens, outputTokens }
          }
          try {
            const obj = JSON.parse(dataLine)
            const delta = obj?.choices?.[0]?.delta?.content
            if (typeof delta === 'string' && delta.length > 0) yield delta
            // Capture usage if present (some providers include it in each chunk, some only in final)
            if (obj?.usage) {
              inputTokens = Number(obj.usage.prompt_tokens ?? inputTokens) || inputTokens
              outputTokens = Number(obj.usage.completion_tokens ?? outputTokens) || outputTokens
            }
          } catch {
            // Malformed JSON – ignore
          }
        }
      }
      // Stream ended without [DONE] – still count it as success.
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
      if (aborted) throw new Error(`[${provider}/${model}] timed out`)
      throw e
    } finally {
      clearTimeout(tid)
      try { reader.releaseLock() } catch { /* ignore */ }
    }
  }
  throw lastError ?? new Error(`[${provider}/${model}] all retries failed`)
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
