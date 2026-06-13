// ─────────────────────────────────────────────────────────────────────────────
// aiSkillEngine.ts — Autonomous Skill Synthesiser
//
// PIPELINE (runs after each aiObserver cycle):
//   Phase D — Doorman rates ALL test prompts from the cycle
//              (SecurityAnalyst + ContentWriter + StudentTester prompts)
//             Scores each on: usefulness, complexity, novelty, real-world value
//             Picks the single highest-scoring prompt.
//
//   Phase S — Skill Synthesiser (strongest available model):
//             1. Classifies the prompt into a skill category
//                (e.g. "Enterprise Frontend", "File Upload", "Math Proof", ...)
//             2. Generates the definitive, expert-level skill definition:
//                - What this skill covers
//                - Trigger conditions (when to invoke it)
//                - Full strategy: how to answer this class of prompt perfectly
//                - Example ideal response structure
//             3. Saves to AiSkill table (upserts by category — keeps best version)
//
//   Phase A — Skill is stored and auto-applied:
//             answerPolish / router reads AiSkill table at runtime.
//             When a user prompt matches a skill's triggerKeywords,
//             the skill's strategy is prepended to the system prompt.
//
// MODEL CHAINS: uses the same premium chains as aiObserver (NIM Nemotron first)
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db'
import { callChat } from './providers'
import type { ProviderId } from './providers'

// ── Model chains (mirrors aiObserver priorities) ──────────────────────────────

type M = { provider: ProviderId; model: string; maxTok?: number }

// DOORMAN — fast, sharp reasoning for scoring
const DOORMAN_CHAIN: M[] = [
  { provider: 'nim',        model: 'nvidia/nemotron-3-ultra-550b-a55b',                   maxTok: 1500 },
  { provider: 'nim',        model: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',             maxTok: 1500 },
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5',            maxTok: 1500 },
  { provider: 'nim',        model: 'nvidia/nemotron-3-super-120b-a12b',                   maxTok: 1500 },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free',              maxTok: 1500 },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free',              maxTok: 1500 },
  { provider: 'openrouter', model: 'nex-agi/nex-n2-pro:free',                            maxTok: 1500 },
  { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b:free',                          maxTok: 1500 },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1:free',                          maxTok: 1500 },
  { provider: 'groq',       model: 'llama-3.3-70b-versatile',                            maxTok: 1500 },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct',                          maxTok: 1000 },
]

// SYNTHESISER — longest context, strongest reasoning for skill generation
const SYNTH_CHAIN: M[] = [
  { provider: 'nim',        model: 'nvidia/nemotron-3-ultra-550b-a55b',                   maxTok: 4096 },
  { provider: 'nim',        model: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',             maxTok: 4096 },
  { provider: 'nim',        model: 'nvidia/nemotron-3-super-120b-a12b',                   maxTok: 4096 },
  { provider: 'nim',        model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5',            maxTok: 4096 },
  { provider: 'nim',        model: 'qwen/qwen3.5-122b-a10b',                              maxTok: 4096 },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free',              maxTok: 4096 },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free',              maxTok: 4096 },
  { provider: 'openrouter', model: 'qwen/qwen3-235b-a22b:free',                          maxTok: 4096 },
  { provider: 'openrouter', model: 'deepseek/deepseek-r1:free',                          maxTok: 4096 },
  { provider: 'openrouter', model: 'nex-agi/nex-n2-pro:free',                            maxTok: 4096 },
  { provider: 'hf',         model: 'Qwen/Qwen2.5-72B-Instruct',                          maxTok: 3000 },
  { provider: 'hf',         model: 'meta-llama/Llama-3.3-70B-Instruct',                  maxTok: 3000 },
]

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ScoredPrompt {
  prompt:       string
  persona:      string
  score:        number   // 0–100
  reasoning:    string
}

export interface GeneratedSkill {
  category:        string   // e.g. "Enterprise Frontend", "Math Proof", "File Upload"
  triggerKeywords: string[] // used at runtime to match user prompts
  description:     string   // what this skill covers
  strategy:        string   // full expert strategy for answering this class
  exampleStructure: string  // ideal response skeleton
  complexity:      'basic' | 'intermediate' | 'advanced' | 'expert'
  sourcePrompt:    string   // the winning prompt that triggered this skill
  sourcePersona:   string
  doormanScore:    number
}

// ── callChain — try models in order until one succeeds ───────────────────────

// ── extractJsonFromText — mirrors the helper in aiObserver.ts ─────────────────
// Extracts the first JSON object/array from raw LLM output, tolerating
// markdown fences, prose preambles, and trailing commentary.
function extractJsonFromText(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*\n([\s\S]*?)\n?```/i)
  if (fenced) {
    const inner = fenced[1].trim()
    if (inner) return inner
  }
  const firstBrace = raw.search(/[{[]/)
  const lastBrace  = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'))
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1).trim()
  }
  return raw.trim()
}

async function callChain(
  chain:      M[],
  system:     string,
  user:       string,
  logPrefix:  string,
  timeoutMs = 120_000,
): Promise<string> {
  let lastErr: unknown = null
  for (const m of chain) {
    const maxTok = m.maxTok ?? 2000
    try {
      console.log(`${logPrefix} → ${m.provider}/${m.model}`)
      const r = await callChat(
        m.provider, m.model,
        [{ role: 'system', content: system }, { role: 'user', content: user }],
        { temperature: 0.2, maxTokens: maxTok, timeoutMs },
      )
      const cleaned = extractJsonFromText(r.text)
      if (!cleaned) throw new Error('Empty response')
      return cleaned
    } catch (e) {
      lastErr = e
      console.warn(`${logPrefix} ${m.provider}/${m.model} failed: ${(e as Error).message?.slice(0, 80)}`)
    }
  }
  throw lastErr ?? new Error('All chain models exhausted')
}

// ── Phase D: Doorman — rate all prompts, pick winner ─────────────────────────

const DOORMAN_SYSTEM = `You are the Doorman — an elite AI quality judge.

Your job: rate a list of test prompts on how VALUABLE it would be to build a dedicated expert skill for that prompt type.

SCORING CRITERIA (each 0-25 points):
1. USEFULNESS      — How often do real users ask this type of question? High-frequency = high score.
2. COMPLEXITY      — Does answering well require genuine expertise, multi-step reasoning, or domain knowledge?
3. NOVELTY         — Is this an underserved area where a specialised skill would dramatically outperform a generic answer?
4. REAL-WORLD VALUE — Would having a dedicated skill for this measurably improve user outcomes?

Total score = sum of 4 criteria (0–100).

Pick the single prompt with the HIGHEST total score.

Respond STRICT JSON only — no prose, no markdown:
{
  "scores": [
    { "prompt": "<exact prompt text>", "persona": "<persona name>", "score": <0-100>, "reasoning": "<2-sentence rationale>" },
    ...
  ],
  "winner": {
    "prompt": "<exact winning prompt text>",
    "persona": "<persona name>",
    "score": <0-100>,
    "reasoning": "<why this is the most valuable skill to build>"
  }
}`

interface DoormanResult {
  scores: ScoredPrompt[]
  winner: ScoredPrompt
}

async function runDoorman(
  allPrompts: Array<{ prompt: string; persona: string }>,
  lp: string,
): Promise<DoormanResult> {
  const promptList = allPrompts
    .map((p, i) => `${i + 1}. [${p.persona}] "${p.prompt}"`)
    .join('\n')

  const userMsg = `Rate these ${allPrompts.length} test prompts and pick the best one to build a skill for:\n\n${promptList}`

  console.log(`${lp}[Doorman] Rating ${allPrompts.length} prompts...`)
  const raw = await callChain(DOORMAN_CHAIN, DOORMAN_SYSTEM, userMsg, `${lp}[Doorman]`)

  const parsed = JSON.parse(raw) as DoormanResult
  if (!parsed.winner?.prompt) throw new Error('Doorman returned no winner')

  console.log(`${lp}[Doorman] Winner (score ${parsed.winner.score}): "${parsed.winner.prompt.slice(0, 80)}"`)
  return parsed
}

// ── Phase S: Skill Synthesiser — generate expert skill definition ─────────────

const SYNTH_SYSTEM = `You are the Skill Synthesiser — a world-class AI capability architect.

Given a high-value prompt, you must:
1. Classify it into a precise SKILL CATEGORY (e.g. "Enterprise React Frontend", "PDF File Parsing", "Differential Equations", "Security Penetration Testing", "Emotional Support Counselling")
2. Generate the definitive expert SKILL DEFINITION that will make the AI give perfect answers for this entire class of prompts — every time, automatically.

The skill will be stored permanently and injected into the AI's system prompt whenever a matching user query arrives.

QUALITY BAR: This skill must represent the absolute peak of expert knowledge for this domain.
Think: "What would a $500/hr specialist know that a generic AI doesn't?"

Respond STRICT JSON only — no markdown, no prose outside JSON:
{
  "category": "<precise skill category name, 2-5 words, Title Case>",
  "triggerKeywords": ["<keyword1>", "<keyword2>", ...],
  "description": "<1-2 sentences: what problem class this skill handles>",
  "complexity": "basic|intermediate|advanced|expert",
  "strategy": "<THE CORE SKILL — 300-600 words of expert strategy, principles, and domain knowledge that transforms average answers into expert-level answers for this category. Include: key principles, common pitfalls to avoid, what distinguishes expert answers from amateur ones, specific techniques, frameworks, or mental models to apply>",
  "exampleStructure": "<ideal response skeleton: how to structure the perfect answer for this type of prompt — sections, ordering, what to include/exclude>"
}`

async function runSynthesiser(
  winner: ScoredPrompt,
  lp: string,
): Promise<GeneratedSkill> {
  const userMsg =
    `WINNING PROMPT (score ${winner.score}/100, from ${winner.persona}):\n"${winner.prompt}"\n\n` +
    `DOORMAN'S REASONING: ${winner.reasoning}\n\n` +
    `Generate the expert skill definition that will make the AI give a perfect, premium answer every time this type of prompt appears.`

  console.log(`${lp}[Synthesiser] Generating skill for: "${winner.prompt.slice(0, 60)}..."`)
  const raw = await callChain(SYNTH_CHAIN, SYNTH_SYSTEM, userMsg, `${lp}[Synthesiser]`, 180_000)

  const parsed = JSON.parse(raw) as Omit<GeneratedSkill, 'sourcePrompt' | 'sourcePersona' | 'doormanScore'>
  if (!parsed.category || !parsed.strategy) throw new Error('Synthesiser returned incomplete skill')

  return {
    ...parsed,
    triggerKeywords: parsed.triggerKeywords ?? [],
    sourcePrompt:   winner.prompt,
    sourcePersona:  winner.persona,
    doormanScore:   winner.score,
  }
}

// ── Phase A: Save skill to DB ─────────────────────────────────────────────────

async function saveSkill(skill: GeneratedSkill, lp: string): Promise<void> {
  // Upsert by category — if a skill for this category already exists,
  // only replace it if the new doormanScore is higher (keeps the best version)
  const existing = await prisma.aiSkill.findUnique({ where: { category: skill.category } })

  if (existing && existing.doormanScore >= skill.doormanScore) {
    console.log(`${lp}[SkillEngine] Existing skill "${skill.category}" (score ${existing.doormanScore}) is better — skipping`)
    return
  }

  await prisma.aiSkill.upsert({
    where:  { category: skill.category },
    update: {
      triggerKeywords:  skill.triggerKeywords.join(','),
      description:      skill.description,
      complexity:       skill.complexity,
      strategy:         skill.strategy,
      exampleStructure: skill.exampleStructure,
      sourcePrompt:     skill.sourcePrompt,
      sourcePersona:    skill.sourcePersona,
      doormanScore:     skill.doormanScore,
      updatedAt:        new Date(),
    },
    create: {
      category:         skill.category,
      triggerKeywords:  skill.triggerKeywords.join(','),
      description:      skill.description,
      complexity:       skill.complexity,
      strategy:         skill.strategy,
      exampleStructure: skill.exampleStructure,
      sourcePrompt:     skill.sourcePrompt,
      sourcePersona:    skill.sourcePersona,
      doormanScore:     skill.doormanScore,
    },
  })

  console.log(`${lp}[SkillEngine] ✅ Skill saved: "${skill.category}" (score ${skill.doormanScore}, complexity: ${skill.complexity})`)
}

// ── Main entry point — called by aiObserver after each cycle ──────────────────

export async function runSkillEngine(
  allPrompts: Array<{ prompt: string; persona: string }>,
  cycleLogPrefix: string,
): Promise<{ category: string; score: number } | null> {
  const lp = `${cycleLogPrefix}[SkillEngine]`

  if (allPrompts.length === 0) {
    console.warn(`${lp} No prompts provided — skipping skill generation`)
    return null
  }

  console.log(`\n${lp} 🎯 Starting skill synthesis pipeline (${allPrompts.length} candidate prompts)...`)

  try {
    // Phase D: Doorman rates and picks winner
    const doormanResult = await runDoorman(allPrompts, lp)

    // Phase S: Synthesiser generates expert skill
    const skill = await runSynthesiser(doormanResult.winner, lp)

    // Phase A: Save to DB
    await saveSkill(skill, lp)

    return { category: skill.category, score: skill.doormanScore }
  } catch (e) {
    console.error(`${lp} Skill engine failed: ${(e as Error).message?.slice(0, 200)}`)
    return null
  }
}

// ── Runtime skill matcher — call this from router/answerPolish ────────────────

export async function getSkillForPrompt(userPrompt: string): Promise<string | null> {
  try {
    const skills = await prisma.aiSkill.findMany({
      where:   { isActive: true },
      orderBy: { doormanScore: 'desc' },
    })

    const lower = userPrompt.toLowerCase()

    for (const skill of skills) {
      const keywords = skill.triggerKeywords.split(',').map(k => k.trim().toLowerCase()).filter(Boolean)
      const matched  = keywords.some(kw => lower.includes(kw))
      if (matched) {
        return [
          `## ACTIVE SKILL: ${skill.category}`,
          `### Domain Expertise`,
          skill.strategy,
          `### Ideal Response Structure`,
          skill.exampleStructure,
        ].join('\n\n')
      }
    }
  } catch (e) {
    console.error('[SkillEngine] getSkillForPrompt error:', (e as Error).message)
  }
  return null
}
