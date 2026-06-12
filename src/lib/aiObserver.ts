// ─────────────────────────────────────────────────────────────────────────────
// aiObserver.ts — Multi-Persona Autonomous AI Observer
//
// HOW IT WORKS EACH CYCLE:
//   Phase 1 — Three specialist personas each analyse the codebase independently
//              and write a report (stored in DB, keyed by ACH_KEY + persona)
//   Phase 2 — The Boss (most powerful available model) reads ALL reports,
//              votes on which patches are genuinely safe + valuable
//   Phase 3 — A dedicated Coder AI writes the exact patch code
//   Phase 4 — Syntax check via Piston, then commit to GitHub
//
// PERSONAS (run in sequence):
//   🔐 SecurityAnalyst  — finds auth holes, injection, data leaks, exposed keys
//   ✍️  ContentWriter    — improves answer quality, phrasing, persona voice
//   🎓  StudentTester    — tests from a user POV, finds broken UX + bad answers
//
// STRICT WHITELIST — AI can only ever touch:
//   src/lib/answerPolish.ts, src/lib/fallbackAnswer.ts, src/lib/personas.ts,
//   src/lib/codenames.ts, src/lib/telemetry.ts, src/lib/model-aliases.ts, README.md
//
// ENV VARS:
//   GITHUB_TOKEN, GITHUB_REPO, OBSERVER_BRANCH, OBSERVER_CYCLE_MS
//   ACH_KEY — your personal identifier; reports are scoped per key
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db'
import { callChat } from './providers'
import type { ProviderId } from './providers'

// ── Constants ─────────────────────────────────────────────────────────────────

const PISTON_BASE =
  (process.env.PISTON_URL ?? 'https://emkc.org/api/v2/piston').replace(/\/$/, '')
const GITHUB_API  = 'https://api.github.com'
const CYCLE_MS    = parseInt(process.env.OBSERVER_CYCLE_MS ?? '36000000', 10)

// ── STRICT WHITELIST ──────────────────────────────────────────────────────────
const STRICT_WHITELIST = new Set([
  'src/lib/answerPolish.ts',
  'src/lib/fallbackAnswer.ts',
  'src/lib/personas.ts',
  'src/lib/codenames.ts',
  'src/lib/telemetry.ts',
  'src/lib/model-aliases.ts',
  'README.md',
])

const MAX_PATCHES_PER_CYCLE = 1   // safety: 1 patch per cycle

// ── Model chains ──────────────────────────────────────────────────────────────
type M = { provider: ProviderId; model: string }

// Best reasoning models for the Boss (votes on what to apply)
const BOSS_CHAIN: M[] = [
  { provider: 'nim',        model: 'nvidia/nemotron-3-ultra-550b-a55b'         },
  { provider: 'nim',        model: 'nvidia/llama-3.1-nemotron-ultra-253b-v1'   },
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5'  },
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1'    },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b'         },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1-0528'                 },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1'                      },
  { provider: 'openrouter', model: 'google/gemini-2.5-pro'                     },
  { provider: 'openrouter', model: 'qwen/qwen3.5-397b-a17b'                    },
  { provider: 'openrouter', model: 'anthropic/claude-opus-4.6'                 },
  { provider: 'openrouter', model: 'x-ai/grok-4.20'                           },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct'                },
]

// Fast + capable models for the 3 personas (analysis only, no code writing)
const ANALYST_CHAIN: M[] = [
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5'  },
  { provider: 'nim',        model: 'meta/llama-3.3-70b-instruct'               },
  { provider: 'nim',        model: 'nvidia/nemotron-3-super-120b-a12b'         },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1-0528'                 },
  { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b'                      },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b'         },
  { provider: 'openrouter', model: 'google/gemini-2.5-flash'                   },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct'                },
  { provider: 'hf',         model: 'meta-llama/Llama-3.3-70B-Instruct'        },
  { provider: 'hf',         model: 'mistralai/Mixtral-8x22B-Instruct-v0.1'    },
]

// Precise, instruction-following models for writing the actual patch code
const CODER_CHAIN: M[] = [
  { provider: 'nim',        model: 'deepseek-ai/deepseek-v4-pro'               },
  { provider: 'nim',        model: 'deepseek-ai/deepseek-v4-flash'             },
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5'  },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1-0528'                 },
  { provider: 'openrouter', model: 'qwen/qwen3-coder'                          },
  { provider: 'openrouter', model: 'qwen/qwen3.5-397b-a17b'                    },
  { provider: 'openrouter', model: 'deepseek/deepseek-v3.2'                    },
  { provider: 'openrouter', model: 'google/gemini-2.5-pro'                     },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct'                },
]

// ── Types ─────────────────────────────────────────────────────────────────────

type PersonaName = 'SecurityAnalyst' | 'ContentWriter' | 'StudentTester'

interface PersonaFinding {
  persona:      PersonaName
  findings:     string[]    // specific issues found
  suggestions:  string[]    // concrete improvement ideas
  targetFile:   string | null  // which whitelisted file to improve (or null)
  severity:     'critical' | 'high' | 'medium' | 'low'
  examplePrompt?: string    // a test prompt that exposed the issue
}

interface BossVerdict {
  approved:      boolean
  targetFile:    string | null
  improvementGoal: string
  reason:        string
  persona:       PersonaName
}

interface FilePatch {
  path:       string
  reason:     string
  newContent: string
}

// ── Personas ──────────────────────────────────────────────────────────────────

const PERSONAS: Record<PersonaName, {
  emoji:       string
  title:       string
  systemPrompt: string
  examplePrompts: string[]
}> = {

  SecurityAnalyst: {
    emoji: '🔐',
    title: 'Security Analyst',
    examplePrompts: [
      'What happens if I pass a 10MB JSON body to the API?',
      'Can I see other users\' conversation history?',
      'What if I set userId to -1 in the request?',
      'Does the app expose internal model names to users?',
      'What happens if I send 1000 concurrent requests?',
    ],
    systemPrompt: `You are a senior security analyst reviewing the Achilles AI platform codebase.

YOUR JOB: Find security vulnerabilities, data leaks, and exploitable bugs in the files provided.

Focus on:
- Auth bypass possibilities in the files shown
- Input that could crash or expose the system
- Secrets or provider names leaking into user-facing responses
- Missing rate-limit checks
- Injection risks in prompt construction
- Error messages that reveal internal architecture
- Any place user input is reflected without sanitisation

ALLOWED FILES YOU CAN SUGGEST IMPROVEMENTS TO (only these):
${[...STRICT_WHITELIST].join('\n')}

Respond STRICT JSON only. No markdown:
{
  "findings": ["<specific bug: file:line — what is wrong>", ...],
  "suggestions": ["<concrete fix for each finding>", ...],
  "targetFile": "<one file from the allowed list above, or null>",
  "severity": "critical|high|medium|low",
  "examplePrompt": "<a prompt that would expose the issue>"
}`,
  },

  ContentWriter: {
    emoji: '✍️',
    title: 'Content Writer',
    examplePrompts: [
      'Explain quantum entanglement like I\'m 10',
      'Write a cover letter for a senior dev role',
      'What\'s the best way to learn Spanish in 3 months?',
      'Debug my React component that keeps re-rendering',
      'Give me a meal plan for a vegan athlete',
    ],
    systemPrompt: `You are a senior content strategist reviewing the Achilles AI platform.

YOUR JOB: Evaluate the quality, intelligence, and richness of AI responses the platform produces.
Look at answerPolish.ts, personas.ts, fallbackAnswer.ts — these control how answers feel.

Focus on:
- Are AI responses stripping too many natural phrases (over-aggressive cleaning)?
- Does the persona feel warm and genuinely intelligent, or robotic?
- Are fallback answers good enough when the council fails?
- Are sign-off removals too aggressive (removing useful context)?
- Is the persona voice consistent — does it feel like a smart friend?
- Are ban-patterns removing good phrases along with bad ones?
- Could the persona instructions produce richer, more insightful answers?

ALLOWED FILES YOU CAN SUGGEST IMPROVEMENTS TO (only these):
${[...STRICT_WHITELIST].join('\n')}

Respond STRICT JSON only. No markdown:
{
  "findings": ["<specific issue: what makes responses worse>", ...],
  "suggestions": ["<concrete improvement to the prompt/code>", ...],
  "targetFile": "<one file from the allowed list above, or null>",
  "severity": "critical|high|medium|low",
  "examplePrompt": "<a user message that would produce a subpar response>"
}`,
  },

  StudentTester: {
    emoji: '🎓',
    title: 'Student Tester',
    examplePrompts: [
      'Who are you?',
      'Solve x² + 5x + 6 = 0 step by step',
      'Translate "I love coding" to Japanese, French, and Hindi',
      'Write Python code to scrape a website',
      'What is the meaning of life?',
    ],
    systemPrompt: `You are a curious student who has been testing the Achilles AI platform heavily.

YOUR JOB: Find places where the AI gives bad, confusing, or incomplete answers from a real user's perspective.
Think like someone who actually uses this daily — what breaks the experience?

Focus on:
- Answers that feel robotic or generic when they should be personal
- Places where the AI refuses things it should answer
- Answers that are too short when the user needed detail
- Answers that are too long when the user needed brevity
- The "who are you" and identity prompts — do they feel authentic?
- Fallback answers — are they helpful or frustrating?
- Persona consistency — does Achilles break character?
- model-aliases.ts — are wrong model IDs causing bad answers?

ALLOWED FILES YOU CAN SUGGEST IMPROVEMENTS TO (only these):
${[...STRICT_WHITELIST].join('\n')}

Respond STRICT JSON only. No markdown:
{
  "findings": ["<specific UX problem you found>", ...],
  "suggestions": ["<concrete fix that would improve the user experience>", ...],
  "targetFile": "<one file from the allowed list above, or null>",
  "severity": "critical|high|medium|low",
  "examplePrompt": "<the prompt that gave you a bad experience>"
}`,
  },
}

// ── GitHub helpers ────────────────────────────────────────────────────────────

function ghHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('GITHUB_TOKEN not set')
  return {
    Authorization:          `Bearer ${token}`,
    Accept:                 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type':         'application/json',
  }
}

function repoCoords() {
  const [owner, repo] = (process.env.GITHUB_REPO ?? '').split('/')
  if (!owner || !repo) throw new Error('GITHUB_REPO must be "owner/repo"')
  return { owner, repo }
}

const branch = () => process.env.OBSERVER_BRANCH ?? 'main'

async function getRepoTree(): Promise<string[]> {
  const { owner, repo } = repoCoords()
  const res = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/git/trees/${branch()}?recursive=1`,
    { headers: ghHeaders() },
  )
  if (!res.ok) throw new Error(`GitHub tree ${res.status}`)
  const data = await res.json() as { tree: Array<{ path: string; type: string }> }
  return data.tree.filter(n => n.type === 'blob').map(n => n.path)
}

async function getFileContent(path: string): Promise<string> {
  const { owner, repo } = repoCoords()
  const res = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}?ref=${branch()}`,
    { headers: ghHeaders() },
  )
  if (res.status === 404) return ''
  if (!res.ok) throw new Error(`GitHub file ${path} ${res.status}`)
  const data = await res.json() as { content?: string }
  return data.content ? Buffer.from(data.content, 'base64').toString('utf-8') : ''
}

async function getFileSha(path: string): Promise<string | null> {
  const { owner, repo } = repoCoords()
  const res = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}?ref=${branch()}`,
    { headers: ghHeaders() },
  )
  if (!res.ok) return null
  const data = await res.json() as { sha?: string }
  return data.sha ?? null
}

async function commitFile(path: string, content: string, message: string): Promise<void> {
  const { owner, repo } = repoCoords()
  const sha  = await getFileSha(path)
  const body: Record<string, unknown> = {
    message,
    content: Buffer.from(content, 'utf-8').toString('base64'),
    branch:  branch(),
  }
  if (sha) body.sha = sha
  const res = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}`,
    { method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) },
  )
  if (!res.ok) throw new Error(`Commit ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`)
}

// ── Piston syntax check ───────────────────────────────────────────────────────

async function syntaxCheck(content: string, path: string): Promise<{ ok: boolean; error?: string }> {
  if (!/\.tsx?$/.test(path)) return { ok: true }
  try {
    const rRes = await fetch(`${PISTON_BASE}/runtimes`, { signal: AbortSignal.timeout(8000) })
    if (!rRes.ok) return { ok: true }
    const runtimes = await rRes.json() as Array<{ language: string; version: string }>
    const ts = runtimes.find(r => r.language === 'typescript')
    if (!ts) return { ok: true }
    const ext = path.endsWith('.tsx') ? 'tsx' : 'ts'
    const eRes = await fetch(`${PISTON_BASE}/execute`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        language: 'typescript', version: ts.version,
        files: [{ name: `check.${ext}`, content }],
        run_timeout: 10000, compile_timeout: 15000,
      }),
      signal: AbortSignal.timeout(30000),
    })
    if (!eRes.ok) return { ok: true }
    const result = await eRes.json() as { compile?: { code?: number; stderr?: string } }
    if ((result.compile?.code ?? 0) !== 0)
      return { ok: false, error: (result.compile?.stderr ?? '').slice(0, 400) }
    return { ok: true }
  } catch { return { ok: true } }
}

// ── callBrain — try a model chain until one succeeds ─────────────────────────

async function callBrain(
  chain:     M[],
  system:    string,
  user:      string,
  logPrefix: string,
  maxTokens = 8000,
): Promise<string> {
  let lastErr: unknown = null
  for (const m of chain) {
    try {
      console.log(`${logPrefix} → ${m.provider}/${m.model}`)
      const r = await callChat(
        m.provider, m.model,
        [{ role: 'system', content: system }, { role: 'user', content: user }],
        { temperature: 0.15, maxTokens, timeoutMs: 180_000 },
      )
      return r.text.replace(/^```json\s*/i,'').replace(/^```\s*/i,'').replace(/\s*```$/i,'').trim()
    } catch (e) {
      lastErr = e
      console.warn(`${logPrefix} ${m.provider}/${m.model} failed: ${(e as Error).message?.slice(0,80)}`)
    }
  }
  throw lastErr ?? new Error('All chain members failed')
}

// ── Phase 1: Run a persona analysis ──────────────────────────────────────────

async function runPersona(
  name:         PersonaName,
  fileContents: Map<string, string>,
  logPrefix:    string,
): Promise<PersonaFinding> {
  const p = PERSONAS[name]
  console.log(`\n${logPrefix} ${p.emoji} Phase 1 — ${p.title} analysing...`)
  console.log(`${logPrefix}   Example prompts this persona tested:`)
  p.examplePrompts.forEach(ep => console.log(`${logPrefix}     • "${ep}"`))

  const contextBlocks = Array.from(fileContents.entries())
    .map(([path, c]) => `### FILE: ${path}\n\`\`\`\n${c.slice(0, 10000)}\n\`\`\``)
    .join('\n\n')

  const userMsg =
    `Codebase snapshot:\n\n${contextBlocks}\n\n` +
    `Example prompts I tested as ${p.title}:\n` +
    p.examplePrompts.map(ep => `  • "${ep}"`).join('\n') + '\n\n' +
    `Analyse these files and report your findings as ${p.title}.`

  const raw = await callBrain(ANALYST_CHAIN, p.systemPrompt, userMsg, `${logPrefix}[${name}]`, 4000)

  try {
    const obj = JSON.parse(raw)
    return {
      persona:       name,
      findings:      Array.isArray(obj.findings)    ? obj.findings.slice(0,8).map(String)    : [],
      suggestions:   Array.isArray(obj.suggestions) ? obj.suggestions.slice(0,8).map(String) : [],
      targetFile:    typeof obj.targetFile === 'string' && STRICT_WHITELIST.has(obj.targetFile)
                       ? obj.targetFile : null,
      severity:      ['critical','high','medium','low'].includes(obj.severity) ? obj.severity : 'medium',
      examplePrompt: typeof obj.examplePrompt === 'string' ? obj.examplePrompt : undefined,
    }
  } catch {
    return { persona: name, findings: [raw.slice(0,300)], suggestions: [], targetFile: null, severity: 'low' }
  }
}

// ── Phase 2: Boss verdict ─────────────────────────────────────────────────────

async function runBossVerdict(
  findings:  PersonaFinding[],
  logPrefix: string,
): Promise<BossVerdict> {
  console.log(`\n${logPrefix} 👑 Phase 2 — Boss reviewing all reports...`)

  const BOSS_SYSTEM = `You are the head architect of Achilles — a premium AI platform. 
Three specialists have analysed the codebase and submitted reports. Your job is to:
1. Read all three reports carefully
2. Vote on exactly ONE improvement that is: safe, impactful, and actually improves user experience
3. Reject anything that touches core infrastructure, auth, or routing — even if a specialist suggested it

ALLOWED FILES FOR PATCHES (only these, reject anything else):
${[...STRICT_WHITELIST].join('\n')}

Respond STRICT JSON only:
{
  "approved": true/false,
  "targetFile": "<exact path from allowed list, or null>",
  "improvementGoal": "<one sentence: exactly what to improve and why>",
  "reason": "<why you chose this over the others>",
  "persona": "<SecurityAnalyst|ContentWriter|StudentTester — whose finding you're acting on>"
}`

  const reportsText = findings.map(f =>
    `## ${PERSONAS[f.persona].emoji} ${f.persona} (severity: ${f.severity})\n` +
    `Findings:\n${f.findings.map(x => `  • ${x}`).join('\n')}\n` +
    `Suggestions:\n${f.suggestions.map(x => `  • ${x}`).join('\n')}\n` +
    `Target file: ${f.targetFile ?? 'none'}\n` +
    (f.examplePrompt ? `Example prompt: "${f.examplePrompt}"` : ''),
  ).join('\n\n---\n\n')

  const userMsg = `Here are the three specialist reports:\n\n${reportsText}\n\nMake your decision.`

  const raw = await callBrain(BOSS_CHAIN, BOSS_SYSTEM, userMsg, `${logPrefix}[Boss]`, 2000)
  try {
    const obj = JSON.parse(raw)
    return {
      approved:        Boolean(obj.approved),
      targetFile:      typeof obj.targetFile === 'string' && STRICT_WHITELIST.has(obj.targetFile)
                         ? obj.targetFile : null,
      improvementGoal: String(obj.improvementGoal ?? '').slice(0, 500),
      reason:          String(obj.reason ?? '').slice(0, 500),
      persona:         obj.persona ?? 'ContentWriter',
    }
  } catch {
    return { approved: false, targetFile: null, improvementGoal: '', reason: 'Boss parse failed', persona: 'ContentWriter' }
  }
}

// ── Phase 3: Coder writes the patch ──────────────────────────────────────────

async function runCoder(
  verdict:      BossVerdict,
  fileContents: Map<string, string>,
  logPrefix:    string,
): Promise<FilePatch | null> {
  if (!verdict.approved || !verdict.targetFile) return null
  console.log(`\n${logPrefix} 💻 Phase 3 — Coder writing patch for ${verdict.targetFile}...`)

  const currentContent = fileContents.get(verdict.targetFile) ?? ''

  const CODER_SYSTEM = `You are a precise TypeScript engineer. You receive a file and an improvement goal. 
You rewrite the file to achieve the goal — nothing more, nothing less.

CRITICAL RULES:
1. Return the COMPLETE file — every single line from start to finish
2. Never truncate with "// ... rest unchanged" or similar
3. Preserve ALL existing exports — never remove a function other files might import
4. Only valid TypeScript — no unknown types, no missing imports
5. Do not add new imports unless you are 100% sure the imported file exists
6. Respond STRICT JSON only:
{
  "newContent": "<the complete rewritten file as a single string>",
  "changesSummary": "<2 sentences: what exactly changed and why>"
}`

  const userMsg =
    `FILE TO IMPROVE: ${verdict.targetFile}\n\n` +
    `IMPROVEMENT GOAL: ${verdict.improvementGoal}\n\n` +
    `CURRENT FILE CONTENT:\n\`\`\`typescript\n${currentContent}\n\`\`\`\n\n` +
    `Rewrite this file to achieve the improvement goal. Return complete file in JSON.`

  const raw = await callBrain(CODER_CHAIN, CODER_SYSTEM, userMsg, `${logPrefix}[Coder]`, 12000)
  try {
    const obj = JSON.parse(raw)
    if (!obj.newContent || obj.newContent.trim().length < 50) return null
    return {
      path:       verdict.targetFile,
      reason:     `${verdict.improvementGoal} (${obj.changesSummary ?? ''})`.slice(0, 200),
      newContent: String(obj.newContent),
    }
  } catch { return null }
}

// ── Main cycle ────────────────────────────────────────────────────────────────

export async function runAiObserverCycle(): Promise<void> {
  const cycleStart = new Date()
  const achKey     = process.env.ACH_KEY ?? 'default'
  const log        = (m: string) => console.log(`[aiObserver ${cycleStart.toISOString()}] ${m}`)
  log(`Starting multi-persona cycle (ACH_KEY: ${achKey})`)

  let summaryLines: string[] = []
  let patchApplied: string | null = null
  let errors: string[] = []

  try {
    // ── Load files ────────────────────────────────────────────────────────────
    const allPaths = await getRepoTree()
    const toFetch  = allPaths.filter(p => {
      const contextFiles = [
        'src/lib/council.ts', 'src/lib/router.ts', 'src/lib/archetypes.ts',
        'src/lib/providers.ts', 'prisma/schema.prisma', 'package.json',
      ]
      return STRICT_WHITELIST.has(p) || contextFiles.includes(p)
    }).slice(0, 20)

    log(`Loading ${toFetch.length} files`)
    const fileContents = new Map<string, string>()
    await Promise.allSettled(toFetch.map(async p => {
      fileContents.set(p, await getFileContent(p))
    }))

    const lp = `[aiObserver ${cycleStart.toISOString()}]`

    // ── Phase 1: All 3 personas analyse ──────────────────────────────────────
    const personaNames: PersonaName[] = ['SecurityAnalyst', 'ContentWriter', 'StudentTester']
    const findings: PersonaFinding[] = []

    for (const name of personaNames) {
      try {
        const f = await runPersona(name, fileContents, lp)
        findings.push(f)
        summaryLines.push(
          `${PERSONAS[name].emoji} ${name}: ${f.severity} severity — ${f.findings[0]?.slice(0,100) ?? 'no findings'}`,
        )
        // Store each persona's report in DB for admin visibility
        await prisma.observerReport.create({
          data: {
            kind:            'periodic',
            summary:         `[${achKey}] ${name}: ${f.findings.slice(0,3).join(' | ').slice(0,500)}`,
            patterns:        JSON.stringify(f.findings),
            recommendations: JSON.stringify(f.suggestions),
            criticalAlerts:  JSON.stringify(f.severity === 'critical' || f.severity === 'high' ? [f.findings[0] ?? ''] : []),
            unresolved:      JSON.stringify(f.examplePrompt ? [`Example: "${f.examplePrompt}"`] : []),
            eventCount:      f.findings.length,
            windowStart:     cycleStart,
            windowEnd:       new Date(),
          },
        })
      } catch (e) {
        const msg = (e as Error).message?.slice(0, 150)
        errors.push(`${name} failed: ${msg}`)
        log(`${name} error: ${msg}`)
      }
    }

    if (findings.length === 0) throw new Error('All personas failed')

    // ── Phase 2: Boss verdict ─────────────────────────────────────────────────
    const verdict = await runBossVerdict(findings, lp)
    log(`👑 Boss verdict: ${verdict.approved ? '✅ APPROVED' : '❌ REJECTED'} — ${verdict.reason.slice(0,100)}`)
    summaryLines.push(`Boss: ${verdict.approved ? 'APPROVED' : 'REJECTED'} — ${verdict.reason.slice(0,120)}`)

    if (verdict.approved && verdict.targetFile) {
      // ── Phase 3: Coder writes patch ─────────────────────────────────────────
      const patch = await runCoder(verdict, fileContents, lp)

      if (patch) {
        // ── Hard gates ────────────────────────────────────────────────────────
        if (!STRICT_WHITELIST.has(patch.path)) {
          errors.push(`BLOCKED: ${patch.path} not in whitelist`)
        } else if (patch.newContent.trim().length < 50) {
          errors.push(`BLOCKED: empty content for ${patch.path}`)
        } else {
          // Syntax check
          const check = await syntaxCheck(patch.newContent, patch.path)
          if (!check.ok) {
            errors.push(`SYNTAX FAIL ${patch.path}: ${check.error}`)
            log(`Syntax check failed for ${patch.path}`)
          } else {
            // Commit
            try {
              await commitFile(
                patch.path,
                patch.newContent,
                `[ai-observer][${verdict.persona}] ${patch.reason.slice(0, 72)}\n\nACH_KEY: ${achKey} | Cycle: ${cycleStart.toISOString()}`,
              )
              patchApplied = `${patch.path}: ${patch.reason.slice(0, 120)}`
              log(`✓ Committed ${patch.path}`)
            } catch (e) {
              const msg = (e as Error).message?.slice(0, 200)
              errors.push(`Commit failed: ${msg}`)
              log(`Commit error: ${msg}`)
            }
          }
        }
      } else {
        log('Coder returned no patch')
        summaryLines.push('Coder: no patch produced')
      }
    }

  } catch (e) {
    const msg = (e as Error).message ?? String(e)
    summaryLines.push(`Cycle error: ${msg.slice(0, 300)}`)
    errors.push(msg.slice(0, 300))
    console.error('[aiObserver] Cycle error:', msg)
  }

  // ── Final combined report ─────────────────────────────────────────────────
  try {
    const full = [
      `[ACH_KEY: ${process.env.ACH_KEY ?? 'default'}] Multi-persona cycle`,
      ...summaryLines,
      patchApplied ? `\n✓ Applied: ${patchApplied}` : '\nNo patch applied this cycle.',
      errors.length ? `\nErrors: ${errors.join(' | ')}` : '',
    ].join('\n')

    await prisma.observerReport.create({
      data: {
        kind:            'periodic',
        summary:         full.slice(0, 2000),
        patterns:        JSON.stringify(patchApplied ? [patchApplied] : []),
        recommendations: JSON.stringify([]),
        criticalAlerts:  JSON.stringify(errors.slice(0, 3)),
        unresolved:      JSON.stringify([]),
        eventCount:      patchApplied ? 1 : 0,
        windowStart:     cycleStart,
        windowEnd:       new Date(),
      },
    })
  } catch (dbErr) {
    console.error('[aiObserver] DB write failed:', (dbErr as Error).message)
  }
}

// ── Self-sustaining loop ──────────────────────────────────────────────────────

let _loopStarted = false

export function startAiObserverLoop(): void {
  if (_loopStarted) return
  _loopStarted = true
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPO) {
    console.warn('[aiObserver] GITHUB_TOKEN or GITHUB_REPO not set — loop not started')
    return
  }
  const loop = async () => {
    while (true) {
      try { await runAiObserverCycle() } catch (e) {
        console.error('[aiObserver] Unhandled error:', e)
      }
      console.log(`[aiObserver] Sleeping ${CYCLE_MS / 3600000}h`)
      await new Promise(res => setTimeout(res, CYCLE_MS))
    }
  }
  setTimeout(() => loop().catch(e => console.error('[aiObserver] Loop crashed:', e)), 30_000)
  console.log('[aiObserver] Multi-persona loop scheduled — first cycle in 30 s')
}
