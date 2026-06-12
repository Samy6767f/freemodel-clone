// Observer — the AI that watches the council and learns from its failures.
//
// Reads recent CouncilEvent rows, asks the judge archetype chain to analyse
// the patterns (with rotation so a Groq quota-exhaustion doesn't also kill
// the Observer), and writes findings to ObserverReport. The admin
// /admin/observer page renders the latest report + live health stats; a
// Vercel cron fires every 6 hours.

import { prisma } from './db'
import { callChat } from './providers'
import { getAllModelHealth } from './telemetry'
import { ARCHETYPE_CHAINS } from './archetypes'

export type Report = {
  summary: string
  patterns: string[]
  recommendations: string[]
  criticalAlerts: string[]
  unresolved: string[]
  eventCount: number
  windowStart: Date
  windowEnd: Date
}

const SYSTEM_PROMPT = `You are the Observer — an AI that monitors a council of LLMs called Achilles. You read the council's telemetry and write a short, structured report so the operator can fix problems quickly.

Return STRICT JSON only. No markdown, no prose outside JSON. Schema:
{
  "summary": "<one paragraph, plain English, what's happening>",
  "patterns": ["<concrete observation 1>", "<observation 2>", ...],     // up to 6
  "recommendations": ["<concrete action 1>", ...],                       // up to 5, actionable
  "criticalAlerts": ["<urgent issue>", ...],                            // 0-3, only the most pressing
  "unresolved": ["<question that needs human review>", ...]             // 0-3
}

Rules:
- Be specific: name the (provider/model), the failure rate, the error class.
- Recommendations must be actionable — "deprecate X", "raise timeout to Y", "swap workflow Z member from A to B".
- Critical alerts = anything user-visible RIGHT NOW (judge down, all workflows in a mode broken, total workflow failure rate >25%).
- If everything is healthy, say so plainly and leave critical empty.`

/** Pulls the last `windowHours` of telemetry, summarises it as text, asks
 *  Groq to analyse, and writes the result to ObserverReport. Returns the
 *  report so admin endpoints can render it without a second DB roundtrip. */
export async function runObserverCycle(
  kind: 'periodic' | 'manual' | 'alert' = 'periodic',
  windowHours: number = 6,
): Promise<Report> {
  const windowEnd = new Date()
  const windowStart = new Date(windowEnd.getTime() - windowHours * 60 * 60 * 1000)

  const [events, workflowSummary, health] = await Promise.all([
    prisma.councilEvent.count({ where: { createdAt: { gte: windowStart } } }),
    prisma.councilEvent.groupBy({
      by: ['workflow', 'mode', 'ok'],
      where: {
        kind: 'workflow_complete',
        createdAt: { gte: windowStart },
        workflow: { not: null },
      },
      _count: { _all: true },
      _avg: { latencyMs: true },
    }),
    getAllModelHealth(windowHours * 60 * 60 * 1000),
  ])

  // Pre-digest the data into a compact form for the LLM. Keeps the prompt
  // cheap and forces the analysis onto numbers, not raw rows.
  const digest = {
    window: { startISO: windowStart.toISOString(), endISO: windowEnd.toISOString(), hours: windowHours },
    totalEvents: events,
    perWorkflowMode: workflowSummary.map((w) => ({
      workflow: w.workflow,
      mode: w.mode,
      ok: w.ok,
      count: w._count._all,
      avgLatencyMs: Math.round(w._avg.latencyMs ?? 0),
    })),
    perModel: health.slice(0, 40).map((h) => ({
      provider: h.provider,
      model: h.model,
      calls: h.calls,
      okRate: Number(h.okRate.toFixed(3)),
      p50LatencyMs: h.p50LatencyMs,
      p95LatencyMs: h.p95LatencyMs,
      lastErrorClass: h.lastErrorClass ?? null,
      lastErrorMsg: h.lastErrorMsg?.slice(0, 120) ?? null,
    })),
  }

  let parsed: Report
  // Use the judge archetype chain (leading with Gemini Flash-Lite, falling
  // back through Groq → Gemini Flash → NIM) so the Observer doesn't go dark
  // when Groq's daily quota is the very thing being monitored for exhaustion.
  const judgeChain = ARCHETYPE_CHAINS.judge
  let r: Awaited<ReturnType<typeof callChat>> | null = null
  let lastErr: any = null
  for (const member of judgeChain) {
    try {
      r = await callChat(
        member.provider,
        member.model,
        [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: 'TELEMETRY DIGEST:\n' + JSON.stringify(digest, null, 2) },
        ],
        {
          temperature: 0.1,
          maxTokens: 900,
          timeoutMs: 25_000,
          extra: { response_format: { type: 'json_object' } },
        },
      )
      break  // success — stop trying
    } catch (e) {
      lastErr = e
      // try next member
    }
  }
  try {
    if (!r) throw lastErr ?? new Error('all judge chain members failed')
    const obj = JSON.parse(r.text)
    parsed = {
      summary: String(obj.summary ?? 'No summary.').slice(0, 1200),
      patterns: arrStr(obj.patterns, 6),
      recommendations: arrStr(obj.recommendations, 5),
      criticalAlerts: arrStr(obj.criticalAlerts, 3),
      unresolved: arrStr(obj.unresolved, 3),
      eventCount: events,
      windowStart, windowEnd,
    }
  } catch (e: any) {
    // Observer itself failed → write a synthetic minimal report so the
    // dashboard isn't empty and the admin sees the meta-failure.
    parsed = {
      summary: `Observer analysis failed: ${(lastErr?.message ?? 'unknown').slice(0, 200)}`,
      patterns: [],
      recommendations: ['Check provider API keys — the Observer tried the full judge chain and all members failed.'],
      criticalAlerts: ['Observer brain itself is offline.'],
      unresolved: [],
      eventCount: events,
      windowStart, windowEnd,
    }
  }

  // Persist.
  await prisma.observerReport.create({
    data: {
      kind,
      summary: parsed.summary,
      patterns: JSON.stringify(parsed.patterns),
      recommendations: JSON.stringify(parsed.recommendations),
      criticalAlerts: JSON.stringify(parsed.criticalAlerts),
      unresolved: JSON.stringify(parsed.unresolved),
      eventCount: parsed.eventCount,
      windowStart, windowEnd,
    },
  })

  return parsed
}

function arrStr(v: any, max: number): string[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, max).map((x) => String(x).slice(0, 240))
}

/** Read the most recent N reports for the admin timeline. */
export async function getRecentReports(limit: number = 8) {
  const rows = await prisma.observerReport.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
  })
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    createdAt: r.createdAt,
    summary: r.summary,
    patterns: safeJson<string[]>(r.patterns, []),
    recommendations: safeJson<string[]>(r.recommendations, []),
    criticalAlerts: safeJson<string[]>(r.criticalAlerts, []),
    unresolved: safeJson<string[]>(r.unresolved, []),
    windowStart: r.windowStart,
    windowEnd: r.windowEnd,
    eventCount: r.eventCount,
  }))
}

function safeJson<T>(s: string, fallback: T): T {
  try { return JSON.parse(s) as T } catch { return fallback }
}
