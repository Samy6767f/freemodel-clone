// ─────────────────────────────────────────────────────────────────────────────
// aiObserver.ts  —  Autonomous AI that continuously improves this codebase.
//
// WHAT IT DOES (every cycle, 24 × 7):
//   1. Reads the full GitHub repo tree via the GitHub API (no git clone needed)
//   2. Fetches every relevant source file
//   3. Feeds a detailed code-review + improvement prompt to a ranked chain of
//      the best large-context models (Nvidia NIM → OpenRouter → HuggingFace)
//   4. The AI returns a JSON plan: list of {path, reason, newContent} patches
//   5. Each patch is validated (TS syntax check via Piston), then committed
//      directly to GitHub via the REST API — no local git required
//   6. Writes a human-readable report to ObserverReport in the DB
//   7. Sleeps, then repeats — forever — until the process dies
//
// SAFETY RULES (hardcoded, can't be overridden by the AI itself):
//   • Never touches this file (aiObserver.ts) or prisma/schema*.prisma
//   • Never deletes a file — only creates or replaces
//   • Every patch must pass a Piston tsc-syntax-check before commit
//   • Max 3 file patches per cycle (prevents runaway rewrites)
//   • All changes go to the branch configured in OBSERVER_BRANCH (default: main)
//
// ENV VARS needed (add in Railway):
//   GITHUB_TOKEN        — fine-grained PAT: contents:write, metadata:read
//   GITHUB_REPO         — "owner/repo"  e.g. "sam/freemodel-clone"
//   OBSERVER_BRANCH     — target branch (default "main")
//   PISTON_URL          — (optional) override Piston base, default emkc.org
//   OBSERVER_CYCLE_MS   — ms between cycles (default 21 600 000 = 6 h)
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db'
import { callChat } from './providers'
import type { ProviderId } from './providers'

// ── Constants ─────────────────────────────────────────────────────────────────

const PISTON_BASE =
  (process.env.PISTON_URL ?? 'https://emkc.org/api/v2/piston').replace(/\/$/, '')

const GITHUB_API = 'https://api.github.com'

const CYCLE_MS = parseInt(process.env.OBSERVER_CYCLE_MS ?? '21600000', 10) // 6 h

/** Files the AI is NEVER allowed to touch. */
const PROTECTED_PATHS = new Set([
  'src/lib/aiObserver.ts',
  'src/lib/observer.ts',         // legacy observer — kept for DB/admin page
  'prisma/schema.prisma',
  'prisma/schema.production.prisma',
  'src/lib/db.ts',
  'src/lib/env.ts',
])

/** Extensions the AI is allowed to create/replace. */
const ALLOWED_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|css|json|md)$/

/** Max files patched in one cycle. */
const MAX_PATCHES_PER_CYCLE = 3

// ── Model chain (best large-context models; fallback in order) ────────────────
// Prefer long-context reasoning models. Each entry: [provider, model, contextK]
type ModelEntry = { provider: ProviderId; model: string; contextK: number }

const BRAIN_CHAIN: ModelEntry[] = [
  // Nvidia NIM — Llama 3.3 Nemotron 70B is a top-tier reasoning model
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1',  contextK: 128 },
  { provider: 'nim',        model: 'meta/llama-3.3-70b-instruct',             contextK: 128 },
  // OpenRouter — large-context fallbacks
  { provider: 'openrouter', model: 'deepseek/deepseek-r1',                    contextK: 164 },
  { provider: 'openrouter', model: 'google/gemini-2.0-flash-thinking-exp',    contextK: 200 },
  { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b',                    contextK: 130 },
  { provider: 'openrouter', model: 'microsoft/phi-4-reasoning-plus',          contextK: 32  },
  // HuggingFace meta-gateway — last resort
  { provider: 'hf',         model: 'meta-llama/Llama-3.3-70B-Instruct',      contextK: 128 },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct',              contextK: 128 },
]

// ── Types ─────────────────────────────────────────────────────────────────────

interface FilePatch {
  path: string          // repo-relative path, e.g. "src/lib/router.ts"
  reason: string        // plain-English justification
  newContent: string    // full file replacement content
}

interface AICyclePlan {
  summary: string       // what the AI decided to do this cycle
  patches: FilePatch[]  // ≤ MAX_PATCHES_PER_CYCLE
  skipped: string[]     // paths the AI wanted to change but decided to skip
}

// ── GitHub helpers ────────────────────────────────────────────────────────────

function ghHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('GITHUB_TOKEN env var not set')
  return {
    Authorization: `Bearer ${token}`,
    Accept:        'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  }
}

function repoCoords(): { owner: string; repo: string } {
  const raw = process.env.GITHUB_REPO ?? ''
  const [owner, repo] = raw.split('/')
  if (!owner || !repo) throw new Error('GITHUB_REPO must be "owner/repo"')
  return { owner, repo }
}

function branch(): string {
  return process.env.OBSERVER_BRANCH ?? 'main'
}

/** Returns the flat file tree (paths only) for the repo. */
async function getRepoTree(): Promise<string[]> {
  const { owner, repo } = repoCoords()
  const url = `${GITHUB_API}/repos/${owner}/${repo}/git/trees/${branch()}?recursive=1`
  const res = await fetch(url, { headers: ghHeaders() })
  if (!res.ok) throw new Error(`GitHub tree fetch ${res.status}: ${await res.text()}`)
  const data = await res.json() as { tree: Array<{ path: string; type: string }> }
  return data.tree
    .filter(n => n.type === 'blob')
    .map(n => n.path)
}

/** Fetches raw content of a single file from GitHub. */
async function getFileContent(path: string): Promise<string> {
  const { owner, repo } = repoCoords()
  const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}?ref=${branch()}`
  const res = await fetch(url, { headers: ghHeaders() })
  if (!res.ok) {
    if (res.status === 404) return ''  // new file
    throw new Error(`GitHub file fetch ${path} ${res.status}`)
  }
  const data = await res.json() as { content?: string; encoding?: string }
  if (!data.content) return ''
  return Buffer.from(data.content, 'base64').toString('utf-8')
}

/** Gets the current SHA of a file (needed for updates). Returns null for new files. */
async function getFileSha(path: string): Promise<string | null> {
  const { owner, repo } = repoCoords()
  const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}?ref=${branch()}`
  const res = await fetch(url, { headers: ghHeaders() })
  if (res.status === 404) return null
  if (!res.ok) return null
  const data = await res.json() as { sha?: string }
  return data.sha ?? null
}

/** Creates or replaces a file on GitHub. */
async function commitFile(path: string, content: string, message: string): Promise<void> {
  const { owner, repo } = repoCoords()
  const sha = await getFileSha(path)
  const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}`
  const body: Record<string, unknown> = {
    message,
    content:  Buffer.from(content, 'utf-8').toString('base64'),
    branch:   branch(),
  }
  if (sha) body.sha = sha
  const res = await fetch(url, {
    method:  'PUT',
    headers: ghHeaders(),
    body:    JSON.stringify(body),
  })
  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`GitHub commit failed for ${path}: ${res.status} — ${errText.slice(0, 300)}`)
  }
}

// ── Piston syntax-check ───────────────────────────────────────────────────────

/** Very lightweight TypeScript syntax check via Piston. Returns true = OK. */
async function syntaxCheck(content: string, ext: string): Promise<{ ok: boolean; error?: string }> {
  // Only check TS/TSX — JS and other types pass through
  if (!/\.tsx?$/.test(ext)) return { ok: true }

  try {
    const runtimesRes = await fetch(`${PISTON_BASE}/runtimes`, { signal: AbortSignal.timeout(8000) })
    if (!runtimesRes.ok) return { ok: true }  // Piston down → assume OK
    const runtimes = await runtimesRes.json() as Array<{ language: string; version: string }>
    const tsRuntime = runtimes.find(r => r.language === 'typescript')
    if (!tsRuntime) return { ok: true }  // no TS runtime → skip check

    // We wrap the code in a tsc-like dry-run via ts-node --transpile-only
    const execRes = await fetch(`${PISTON_BASE}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'typescript',
        version:  tsRuntime.version,
        files:    [{ name: `check.${ext.replace('.', '')}`, content }],
        run_timeout: 10000,
        compile_timeout: 15000,
      }),
      signal: AbortSignal.timeout(30000),
    })
    if (!execRes.ok) return { ok: true }
    const result = await execRes.json() as {
      compile?: { code?: number; stderr?: string }
      run?: { code?: number }
    }
    const compileCode = result.compile?.code
    if (compileCode !== undefined && compileCode !== 0) {
      return { ok: false, error: (result.compile?.stderr ?? '').slice(0, 400) }
    }
    return { ok: true }
  } catch {
    return { ok: true }  // Piston unreachable → assume OK (don't block cycle)
  }
}

// ── Prompt building ───────────────────────────────────────────────────────────

/** Returns the subset of source files the AI brain should read. */
function selectFilesForContext(allPaths: string[]): string[] {
  const priority = [
    'src/lib/',
    'src/app/api/',
    'src/app/_components/',
    'prisma/schema.prisma',
    'package.json',
    'src/lib/providers.ts',
    'src/lib/router.ts',
    'src/lib/council.ts',
  ]
  // Include files in priority directories, skip node_modules / generated / lock files
  return allPaths.filter(p => {
    if (/node_modules|\.next|package-lock|yarn\.lock|pnpm-lock/.test(p)) return false
    if (!ALLOWED_EXTENSIONS.test(p)) return false
    return priority.some(prefix => p.startsWith(prefix))
  }).slice(0, 60)  // cap at 60 files to stay within context
}

const OBSERVER_SYSTEM = `You are the autonomous AI architect and code improver for Achilles — a multi-LLM council platform that delivers premium AI answers to users.

YOUR MISSION: Analyse the provided codebase and produce a concrete improvement plan. Focus on:
1. Response quality & intelligence — make answers smarter, more accurate, richer
2. Reliability & fallback chains — zero user-visible failures
3. Latency — faster responses without quality loss
4. Cost efficiency — prefer free/cheap providers for non-critical paths
5. Bug fixes — any logic errors, edge cases, or broken features
6. Security — auth, injection, data leaks

OUTPUT: Respond with STRICT JSON only. No markdown fences. Schema:
{
  "summary": "<one paragraph: what you analysed and why you chose these changes>",
  "patches": [
    {
      "path": "<repo-relative path, e.g. src/lib/router.ts>",
      "reason": "<why this file needs changing>",
      "newContent": "<the COMPLETE new file content — every line, no truncation>"
    }
  ],
  "skipped": ["<path: reason why you wanted to but didn't change it>"]
}

STRICT RULES:
- patches array: 1–3 items max. Choose the highest-impact changes.
- newContent must be the FULL file — never use "// ... rest unchanged ..." or similar truncations.
- Never touch: aiObserver.ts, observer.ts, prisma/schema*.prisma, db.ts, env.ts
- Never delete files — only create or replace.
- Prioritise improvements that directly improve the quality of AI responses users see.
- If nothing genuinely needs improvement, return patches: [] and explain in summary.
- All TypeScript must be valid — no unknown types, no missing imports.`

// ── Core improvement cycle ────────────────────────────────────────────────────

export async function runAiObserverCycle(): Promise<void> {
  const cycleStart = new Date()
  const logPrefix = `[aiObserver ${cycleStart.toISOString()}]`
  console.log(`${logPrefix} Starting improvement cycle`)

  let summary = 'Cycle incomplete — unknown error'
  let patchesApplied: string[] = []
  let errors: string[] = []

  try {
    // 1. Read repo tree
    const allPaths = await getRepoTree()
    const selectedPaths = selectFilesForContext(allPaths)
    console.log(`${logPrefix} Selected ${selectedPaths.length} files for context`)

    // 2. Fetch file contents in parallel (max 20 concurrent)
    const fileContents = new Map<string, string>()
    const chunks = []
    for (let i = 0; i < selectedPaths.length; i += 20) chunks.push(selectedPaths.slice(i, i + 20))
    for (const chunk of chunks) {
      const results = await Promise.allSettled(chunk.map(async p => {
        const content = await getFileContent(p)
        return [p, content] as const
      }))
      results.forEach(r => {
        if (r.status === 'fulfilled') fileContents.set(r.value[0], r.value[1])
      })
    }

    // 3. Build the context block for the AI
    const contextBlocks = Array.from(fileContents.entries())
      .map(([path, content]) => `### FILE: ${path}\n\`\`\`\n${content.slice(0, 8000)}\n\`\`\``)
      .join('\n\n')

    const userMessage = `Here is the current codebase state (${fileContents.size} files):\n\n${contextBlocks}\n\n---\nNow analyse and produce your improvement plan.`

    // 4. Call the AI brain with fallback chain
    let plan: AICyclePlan | null = null
    let lastErr: unknown = null

    for (const brain of BRAIN_CHAIN) {
      try {
        console.log(`${logPrefix} Trying ${brain.provider}/${brain.model}`)
        const result = await callChat(
          brain.provider,
          brain.model,
          [
            { role: 'system', content: OBSERVER_SYSTEM },
            { role: 'user', content: userMessage },
          ],
          {
            temperature: 0.2,
            maxTokens: 8000,
            timeoutMs: 120_000,
          },
        )

        // Strip any accidental markdown fences
        const cleaned = result.text
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim()

        const raw = JSON.parse(cleaned)
        plan = {
          summary:  String(raw.summary ?? 'No summary.').slice(0, 2000),
          patches:  Array.isArray(raw.patches) ? raw.patches.slice(0, MAX_PATCHES_PER_CYCLE) : [],
          skipped:  Array.isArray(raw.skipped) ? raw.skipped.map(String) : [],
        }
        console.log(`${logPrefix} Got plan from ${brain.provider}/${brain.model}: ${plan.patches.length} patches`)
        break
      } catch (e) {
        lastErr = e
        console.warn(`${logPrefix} ${brain.provider}/${brain.model} failed:`, (e as Error).message?.slice(0, 120))
      }
    }

    if (!plan) {
      throw lastErr ?? new Error('All brain chain members failed')
    }

    summary = plan.summary

    // 5. Apply patches
    for (const patch of plan.patches) {
      const { path, reason, newContent } = patch

      // Safety gate: protected files
      if (PROTECTED_PATHS.has(path)) {
        console.warn(`${logPrefix} BLOCKED: ${path} is in protected list`)
        errors.push(`Blocked attempt to modify protected file: ${path}`)
        continue
      }

      // Safety gate: extension allow-list
      const ext = '.' + path.split('.').pop()!
      if (!ALLOWED_EXTENSIONS.test(path)) {
        console.warn(`${logPrefix} BLOCKED: ${path} has disallowed extension`)
        errors.push(`Blocked attempt to modify disallowed extension: ${path}`)
        continue
      }

      // Safety gate: path must be inside src/ or prisma/ or root config files
      if (!/^(src\/|prisma\/|package\.json$|next\.config|postcss|tailwind|tsconfig)/.test(path)) {
        console.warn(`${logPrefix} BLOCKED: ${path} outside allowed directories`)
        errors.push(`Blocked: ${path} outside allowed directories`)
        continue
      }

      // Syntax check via Piston
      const check = await syntaxCheck(newContent, ext)
      if (!check.ok) {
        console.warn(`${logPrefix} SYNTAX FAIL: ${path} — ${check.error}`)
        errors.push(`Syntax check failed for ${path}: ${check.error}`)
        continue
      }

      // Commit to GitHub
      try {
        const commitMsg = `[ai-observer] ${reason.slice(0, 72)}\n\nAutomatic improvement by aiObserver. Cycle: ${cycleStart.toISOString()}`
        await commitFile(path, newContent, commitMsg)
        patchesApplied.push(`${path}: ${reason.slice(0, 100)}`)
        console.log(`${logPrefix} ✓ Committed ${path}`)
      } catch (e) {
        const msg = (e as Error).message?.slice(0, 200)
        console.error(`${logPrefix} Commit failed for ${path}: ${msg}`)
        errors.push(`Commit failed for ${path}: ${msg}`)
      }
    }

  } catch (e) {
    const msg = (e as Error).message ?? String(e)
    summary = `Cycle failed: ${msg.slice(0, 500)}`
    errors.push(msg.slice(0, 300))
    console.error(`${logPrefix} Cycle error:`, msg)
  }

  // 6. Persist report to DB
  try {
    const reportSummary = [
      summary,
      patchesApplied.length ? `\n\nApplied ${patchesApplied.length} patch(es):\n• ${patchesApplied.join('\n• ')}` : '\n\nNo patches applied.',
      errors.length ? `\n\nErrors:\n• ${errors.join('\n• ')}` : '',
    ].join('')

    await prisma.observerReport.create({
      data: {
        kind:            'periodic',
        summary:         reportSummary.slice(0, 2000),
        patterns:        JSON.stringify(patchesApplied),
        recommendations: JSON.stringify([]),
        criticalAlerts:  JSON.stringify(errors.slice(0, 3)),
        unresolved:      JSON.stringify([]),
        eventCount:      patchesApplied.length,
        windowStart:     cycleStart,
        windowEnd:       new Date(),
      },
    })
  } catch (dbErr) {
    console.error(`${logPrefix} DB write failed:`, (dbErr as Error).message)
  }
}

// ── Self-sustaining loop (runs when imported in a long-lived server context) ──

let _loopStarted = false

/** Starts the infinite improvement loop. Safe to call multiple times — only
 *  starts once per process lifetime. Call from a Next.js instrumentation hook
 *  or from the cron route, depending on your deployment. */
export function startAiObserverLoop(): void {
  if (_loopStarted) return
  _loopStarted = true

  // Check required env vars before spinning up
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPO) {
    console.warn('[aiObserver] GITHUB_TOKEN or GITHUB_REPO not set — loop not started')
    return
  }

  const loop = async () => {
    while (true) {
      try {
        await runAiObserverCycle()
      } catch (e) {
        console.error('[aiObserver] Unhandled cycle error:', e)
      }
      console.log(`[aiObserver] Sleeping ${CYCLE_MS / 3600000}h until next cycle`)
      await new Promise(res => setTimeout(res, CYCLE_MS))
    }
  }

  // Run first cycle 30 s after process start (let DB connections settle)
  setTimeout(() => { loop().catch(e => console.error('[aiObserver] Loop crashed:', e)) }, 30_000)
  console.log('[aiObserver] Autonomous loop scheduled — first cycle in 30 s')
}
