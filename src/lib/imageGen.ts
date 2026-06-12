// Image generation via NVIDIA NIM (free-tier access with NVIDIA_API_KEY).
//
// Models tried in order:
//   1. black-forest-labs/flux.1-schnell  — fastest, good quality
//   2. black-forest-labs/flux.1-dev      — higher quality, slower
//   3. stabilityai/stable-diffusion-3-medium — fallback
//
// Generated images are cached in-process (Map + TTL) and served via
// /api/image/[id]. Callers get back a short cache ID and a relative URL.

import { randomBytes } from 'crypto'

const NIM_BASE = 'https://integrate.api.nvidia.com/v1'

const IMAGE_MODELS = [
  'black-forest-labs/flux.1-schnell',
  'black-forest-labs/flux.1-dev',
  'stabilityai/stable-diffusion-3-medium',
]

export type ImageGenResult =
  | { ok: true;  id: string; url: string; prompt: string; width: number; height: number }
  | { ok: false; error: string }

// ── In-process image cache (buffer + mime type + TTL) ──────────
export type CachedImage = { data: Buffer; mime: string; createdAt: number }
const IMAGE_CACHE = new Map<string, CachedImage>()
const CACHE_TTL_MS = 30 * 60 * 1000  // 30 minutes

/** Store generated image bytes, return a short cache ID. */
export function cacheImage(data: Buffer, mime = 'image/png'): string {
  purgeExpired()
  const id = randomBytes(12).toString('hex')
  IMAGE_CACHE.set(id, { data, mime, createdAt: Date.now() })
  return id
}

/** Retrieve a cached image. Returns null if missing or expired. */
export function getCachedImage(id: string): CachedImage | null {
  const entry = IMAGE_CACHE.get(id)
  if (!entry) return null
  if (Date.now() - entry.createdAt > CACHE_TTL_MS) {
    IMAGE_CACHE.delete(id)
    return null
  }
  return entry
}

function purgeExpired() {
  const now = Date.now()
  for (const [id, entry] of IMAGE_CACHE) {
    if (now - entry.createdAt > CACHE_TTL_MS) IMAGE_CACHE.delete(id)
  }
}

/** Generate an image from a text prompt using NIM. Returns a cached image ID
 *  and relative URL the council can embed as markdown: ![alt](/api/image/ID) */
export async function generateImage(
  prompt: string,
  opts: { width?: number; height?: number } = {},
): Promise<ImageGenResult> {
  const apiKey = process.env.NVIDIA_API_KEY
  if (!apiKey) return { ok: false, error: 'NVIDIA_API_KEY not set — image generation unavailable.' }

  const width  = opts.width  ?? 1024
  const height = opts.height ?? 1024
  const timeoutMs = 60_000

  for (const model of IMAGE_MODELS) {
    try {
      const ctrl = new AbortController()
      const tid = setTimeout(() => ctrl.abort(), timeoutMs)
      let r: Response
      try {
        r = await fetch(`${NIM_BASE}/images/generations`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify({
            model,
            prompt: prompt.slice(0, 1000),
            n: 1,
            width,
            height,
            response_format: 'b64_json',
          }),
          signal: ctrl.signal,
        })
      } finally {
        clearTimeout(tid)
      }

      if (!r.ok) {
        const err = await r.text().catch(() => '')
        // 429 or 503 → try next model; other errors → bail
        if (r.status === 429 || r.status === 503 || r.status === 422) continue
        return { ok: false, error: `NIM ${model} HTTP ${r.status}: ${err.slice(0, 200)}` }
      }

      const json: any = await r.json()
      const b64 = json?.data?.[0]?.b64_json
      if (!b64) continue

      const data = Buffer.from(b64, 'base64')
      const id  = cacheImage(data, 'image/png')
      return { ok: true, id, url: `/api/image/${id}`, prompt, width, height }
    } catch (e: any) {
      if (e?.name === 'AbortError') continue  // timeout → try next
      // Network error → try next model
    }
  }

  return { ok: false, error: 'All NIM image models unavailable or timed out.' }
}
