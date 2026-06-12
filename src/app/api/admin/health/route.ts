// GET /api/admin/health
// Pings every (provider, model) used by the council registry with a tiny
// 10-token "Reply with OK" call. Returns per-model status so the admin can see
// which keys/model ids are alive without spelunking through Vercel logs.

import { prisma } from '@/lib/db'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { callChat, type ProviderId } from '@/lib/providers'
import { COUNCIL_REGISTRY } from '@/lib/council'
import { codenameFor } from '@/lib/codenames'

export type HealthEntry = {
  id: string
  provider: ProviderId
  model: string
  codename: string
  ok: boolean
  latencyMs: number
  error?: string
  preview?: string
}

export async function GET() {
  try {
    await requireAdminApi()

    // Collect every unique (provider, model) used anywhere in the registry,
    // including judges + synthesizers, so we test the full surface.
    const seen = new Set<string>()
    const checks: { provider: ProviderId; model: string }[] = []
    for (const wf of Object.values(COUNCIL_REGISTRY)) {
      for (const team of Object.values(wf)) {
        for (const m of team.members) {
          const key = `${m.provider}:${m.model}`
          if (!seen.has(key)) { seen.add(key); checks.push(m) }
        }
        if (team.judge !== 'cohere_rerank') {
          const key = `${team.judge.provider}:${team.judge.model}`
          if (!seen.has(key)) { seen.add(key); checks.push(team.judge) }
        }
        if (team.synthesizer) {
          const key = `${team.synthesizer.provider}:${team.synthesizer.model}`
          if (!seen.has(key)) { seen.add(key); checks.push(team.synthesizer) }
        }
      }
    }

    // Hit them all in parallel — cap at 7s per call so a slow one doesn't
    // freeze the whole panel.
    const results: HealthEntry[] = await Promise.all(
      checks.map(async ({ provider, model }) => {
        const id = `${provider}/${model}`
        const codename = codenameFor(id).name
        const start = Date.now()
        try {
          const r = await callChat(provider, model, [
            { role: 'user', content: 'Reply with the single word OK.' },
          ], { temperature: 0, maxTokens: 10, timeoutMs: 7_000 })
          return {
            id, provider, model, codename, ok: true,
            latencyMs: Date.now() - start,
            preview: r.text.slice(0, 40).replace(/\s+/g, ' '),
          }
        } catch (e: any) {
          return {
            id, provider, model, codename, ok: false,
            latencyMs: Date.now() - start,
            error: (e?.message ?? 'unknown').replace(/^\[[^\]]+\]\s*/, '').slice(0, 160),
          }
        }
      }),
    )

    return Response.json({
      checkedAt: new Date().toISOString(),
      total: results.length,
      healthy: results.filter((r) => r.ok).length,
      results: results.sort((a, b) =>
        Number(b.ok) - Number(a.ok) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model),
      ),
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export const runtime = 'nodejs'
export const maxDuration = 30
