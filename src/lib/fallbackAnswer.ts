// Universal-answer fallback. When the council completely fails (all chain
// members 429 / 5xx / timeout), we DON'T want the user to see a raw error.
// Instead we run a quick web_search, refine the snippets through NVIDIA NIM
// (free, fast) into a clean 2-3 sentence answer, and stream it back.
// If NIM is unreachable too, fall through to a rule-based bullet list.
//
// This is the "user should never see a broken answer" guarantee.

import { executeTool } from './tools'
import { env } from './env'
import { searchShouldSkip, extractWeatherLocation } from './toolRunner'

export type FallbackResult = {
  text: string
  backend: string
  sources: { title: string; url: string }[]
}

/** Pick a random element so canned replies don't feel like the same button
 *  being pressed every time — personas.ts rule 22 says "vary it". */
function pick<T>(options: T[]): T {
  return options[Math.floor(Math.random() * options.length)]
}

/** Hardcoded replies for prompts that should NEVER trigger a web search even
 *  when the council fails (meta questions about the AI, greetings, etc).
 *
 *  This only fires on the LAST-RESORT path, but the user doesn't know that —
 *  to them it's still Achilles. Keep these in character with personas.ts:
 *  warm, varied, never "All systems running", and never "council" / "panel" /
 *  provider names (see rule 11 — the fallback shouldn't break character in
 *  ways the main persona explicitly forbids). */
function hardcodedReply(userPrompt: string): string | null {
  const t = userPrompt.trim().toLowerCase()
  if (!t) return null
  // Identity / "who are you" family.
  if (/\b(?:who\s+(?:are|r)\s+(?:you|u)|what\s+are\s+you|what(?:'s|\s+is)\s+your\s+name|introduce\s+yourself|tell\s+me\s+about\s+yourself|what\s+is\s+achilles)\b/.test(t))
    return "I'm Achilles — think of me less like a search engine and more like the friend you'd call when something's broken, confusing, or just on your mind. What's going on?"
  // "Who created / made / built you" family — must never say OpenAI or any provider.
  if (/\b(?:who\s+(?:created|made|built|developed|trained|designed)\s+(?:you|u)|who(?:'s|\s+is)\s+(?:your\s+)?(?:creator|developer|maker|builder|author)|(?:created|made|built|developed)\s+by|your\s+(?:creator|developer|maker)|which\s+(?:company|team|organization|lab)\s+(?:made|built|created|trained)\s+(?:you|u)|are\s+you\s+(?:from|by|made\s+by)\s+(?:openai|meta|google|anthropic|mistral|nvidia|deepseek))\b/.test(t))
    return "I'm Achilles, built by the team that runs this service."
  // "What is the name of that team/company" — follow-up to creator question.
  if (/\b(?:what(?:'s|\s+is)\s+the\s+(?:name|company|team|org(?:anization)?)\s+(?:of|behind|that)\s+(?:team|company|org(?:anization)?|service|product)?|name\s+of\s+(?:the\s+)?(?:team|company|org(?:anization)?))\b/.test(t) ||
      (/\b(?:name\s+of\s+that|that\s+team|that\s+company)\b/.test(t)))
    return pick([
      "The team behind this product — we haven't gone public with a brand name yet.",
      "Achilles is the product name; the team behind it keeps a low profile for now.",
      "Just 'the team behind Achilles' for now — no public brand name yet.",
    ])
  // "What can you do" family.
  if (/\b(?:what\s+can\s+you\s+do|what\s+do\s+you\s+do|how\s+do\s+you\s+work)\b/.test(t))
    return "Code, debugging, writing, research, explaining things, translating, talking through a decision — basically whatever you'd bring to a friend who happens to know a lot. What are you working on?"
  // Bot/AI check — accepts "u"/"r" spellings and "for real".
  if (/\b(?:are?\s+(?:you|u)\s+(?:an?\s+)?(?:ai|bot|robot|human|real)|are?\s+(?:you|u)\s+for\s+real|r\s+u\s+(?:real|an?\s+ai|a\s+bot))\b/.test(t))
    return pick([
      "Yep — AI, but hopefully the least robotic one you've talked to. What's up?",
      "For real! Real AI, fake human. Either way I'm all ears — what's going on?",
      "I am, yeah. Achilles. Doesn't mean this has to feel like talking to a machine, though. What's on your mind?",
    ])
  // Skepticism / pushback — "are u sure", "really?", "seriously", "no way".
  if (/^(?:(?:are?\s+)?(?:you|u)\s+sure(?:\s+about\s+(?:that|it))?|really+|seriously+|for\s+real|no\s+way|fr)[!.?\s]*$/.test(t))
    return pick([
      "Dead sure. Want me to back it up?",
      "Hundred percent. Try me.",
      "Yep, sure about that one. What's making you doubt it?",
      "Positive — but push back if something feels off. I can take it.",
    ])
  // Model / "what model am I using" question.
  if (/\b(?:what\s+model\s+(?:are\s+you|am\s+i\s+using|is\s+this)|which\s+model(?:\s+am\s+i\s+using)?|what(?:'s|\s+is)\s+your\s+model|what\s+ai\s+(?:am\s+i|is\s+this)|are\s+you\s+(?:gpt|claude|gemini|llama|mistral|deepseek|chatgpt))\b/.test(t))
    return pick([
      "I'm Achilles — that's the AI you're talking to. Built by the team that runs this service.",
      "Achilles — that's me. The team behind me hasn't published which model powers things under the hood.",
      "You're talking to Achilles. The spec sheet stays private, but I'm here and ready.",
    ])
  // Greeting — accepts common misspellings (hlo, helo, hii, heyy, yoo).
  if (/^(?:hi+|hello+|hlo|helo|hey+|yo+|sup|wassup|gm|howdy|hola|namaste|good\s*morning|good\s*afternoon|good\s*evening)\b[!.?\s]*$/.test(t))
    return pick([
      "Hey! What's going on?",
      "Hey — what are we working on today?",
      "Hi! What's up?",
      "Hey, good to see you. What's on your mind?",
    ])
  // Good night / sign-off greeting — different energy than "what's up?".
  if (/^(?:gn|good\s*night|nighty\s*night)\b[!.?\s]*$/.test(t))
    return pick(["Night — sleep well.", "Goodnight! Talk soon.", "Night — catch you later."])
  // Personal chat.
  if (/\b(?:how\s+are\s+you|what'?s\s+up|how(?:'s|\s+is)\s+it\s+going)\b/.test(t))
    return pick([
      "Doing well — knee-deep in interesting stuff, as usual. How about you?",
      "Good, thanks for asking. What's going on with you?",
      "Can't complain. What's up with you?",
    ])
  // Bare "why" / "why not" follow-up — nudge for context like a friend would.
  if (/^(?:why|why\s+not|but\s+why)[!.?\s]*$/.test(t))
    return pick([
      "Fair question — give me a little more context and I'll give you the real answer.",
      "Why what, exactly? Catch me up and I'll explain properly.",
    ])
  // Short acknowledgments / reactions.
  if (/^(?:ok(?:ay)?|kk?|cool|nice|great|awesome|lol|lmao|haha+|hmm+|oh+|i\s+see|got\s+it|alright|bet)[!.?\s]*$/.test(t))
    return pick([
      "Cool — what's next?",
      "Alright, what else you got?",
      "Glad we're on the same page. Anything else on your mind?",
    ])
  // Thanks.
  if (/^(?:thanks?|thx|ty|appreciated?|cheers)\b[!.?\s]*$/.test(t))
    return pick(["Anytime!", "Of course!", "Glad it worked out.", "Sure thing."])
  return null
}

const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions'
const NIM_MODEL = 'nvidia/llama-3.3-nemotron-super-49b-v1'  // fallback: try deepseek first

async function refineViaNim(
  query: string,
  results: Array<{ title: string; url: string; snippet: string }>,
): Promise<string | null> {
  if (!env.nvidiaApiKey) return null
  const ctxBlock = results.map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.snippet}`).join('\n\n')
  const prompt = `Answer this question using the search snippets below. Hard rules:
- Output 1-2 sentences. Lead with the actual fact/number/answer — nothing else.
- Pick ONE value and commit to it. Never say a fact "is not specified" and then state related numbers anyway — that is a contradiction and is forbidden.
- No preamble ("Based on...", "Here's what I found"). No citation markers [1] [2]. No "Sources:" section. No "live trackers" or "check X website" suggestions.
- If the snippets genuinely contain no usable number, give your best estimate from training prefixed with "~" — do not explain why you're estimating.

Question: ${query}

Snippets:
${ctxBlock}

Answer:`

  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), 10_000)
  try {
    const r = await fetch(NIM_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.nvidiaApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: NIM_MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        top_p: 0.9,
        max_tokens: 350,
        stream: false,
      }),
      signal: ctrl.signal,
    })
    if (!r.ok) return null
    const j: any = await r.json()
    const text = String(j?.choices?.[0]?.message?.content ?? '').trim()
    return text && text.length > 10 ? text : null
  } catch { return null }
  finally { clearTimeout(tid) }
}

/** Build a polished answer. Tries (in order):
 *  1. Hardcoded reply for identity / greeting prompts (no search at all)
 *  2. Web search + NIM refinement
 *  3. Rule-based snippet render
 *  Returns null only if all three fail. */
export async function buildFallbackAnswer(userPrompt: string): Promise<FallbackResult | null> {
  const q = userPrompt.trim().slice(0, 240)
  if (!q) return null

  // 1. Hardcoded short-circuit.
  const canned = hardcodedReply(q)
  if (canned) {
    return { text: canned, backend: 'hardcoded', sources: [] }
  }

  // 2. Weather queries: dedicated weather API, no scraping/hedging.
  const wxLoc = extractWeatherLocation(q)
  if (wxLoc) {
    try {
      const raw = await executeTool('get_weather', JSON.stringify({ location: wxLoc }))
      const wx = JSON.parse(raw)
      if (wx.ok) {
        const text = `${wx.temperature_c}°C and ${wx.condition} in ${wx.location}${wx.country ? ', ' + wx.country : ''} right now (feels like ${wx.feels_like_c}°C, humidity ${wx.humidity_percent}%, wind ${wx.wind_kph} km/h).`
        return { text, backend: 'open-meteo', sources: [] }
      }
    } catch { /* fall through to general search */ }
  }

  // 3. Web search + NIM refinement.
  try {
    const raw = await executeTool('web_search', JSON.stringify({ query: q, max_results: 5 }))
    const parsed = JSON.parse(raw) as {
      backend?: string
      results?: Array<{ title: string; url: string; snippet: string }>
    }
    const results = parsed.results ?? []
    if (results.length === 0) return null

    const top = results.slice(0, 4)
    const refined = await refineViaNim(q, top)
    if (refined) {
      return {
        text: refined,
        backend: parsed.backend ?? 'unknown',
        sources: top.map((r) => ({ title: r.title, url: r.url })),
      }
    }

    // 3. Rule-based fallback — plain text, no source footer.
    const lines: string[] = []
    const snippet0 = sanitizeSnippet(top[0]?.snippet)
    if (snippet0) lines.push(snippet0)
    if (top[1]) {
      const s1 = sanitizeSnippet(top[1].snippet)
      if (s1 && s1 !== snippet0) lines.push(s1)
    }
    if (lines.length === 0) return null
    return {
      text: lines.join('\n\n'),
      backend: parsed.backend ?? 'unknown',
      sources: top.map((r) => ({ title: r.title, url: r.url })),
    }
  } catch {
    return null
  }
}

/** Should the universal fallback even run for this prompt? Skip when:
 *  - workflow is not info-seeking AND prompt doesn't look like a question
 *  - prompt is in the "search-skip" set (greetings, identity, etc) AND we
 *    already returned a hardcoded reply above (defensive: caller checks
 *    buildFallbackAnswer's return value).
 *  Hardcoded replies still fire via buildFallbackAnswer regardless. */
export function fallbackApplies(workflow: string, userPrompt: string): boolean {
  // Always allow for identity/greeting prompts so the hardcoded reply fires.
  if (hardcodedReply(userPrompt)) return true
  if (['chat', 'research', 'trivial', 'long_context'].includes(workflow)) {
    // But skip if the prompt is too small / unsearchable.
    const skip = searchShouldSkip(userPrompt)
    if (skip.skip && !hardcodedReply(userPrompt)) return false
    return true
  }
  return /\b(what|who|when|where|why|how)\b/i.test(userPrompt)
}

function sanitizeSnippet(s: string): string {
  if (!s) return ''
  return s
    .replace(/\s+/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\[(?:\d{1,3})\]/g, '')
    .trim()
    .slice(0, 320)
}

function shortHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') }
  catch { return url.slice(0, 30) }
}

/** Did the AI essentially refuse / claim ignorance? If so, the post-stream
 *  layer can re-run with search results spliced in. */
const I_DONT_KNOW_RE = /\b(?:i\s+don'?t\s+(?:have|know|possess|currently\s+have)|i\s+cannot\s+(?:answer|access|provide|determine)|i'?m\s+not\s+(?:sure|able\s+to|aware)|i\s+lack\s+(?:current|real-time|up-to-date)|sorry,?\s+i\s+(?:don'?t|cannot)|unfortunately,?\s+i\s+(?:don'?t|cannot|am\s+not)|no\s+current\s+information\s+available)\b/i
export function answerLooksLikeIDontKnow(answer: string): boolean {
  const head = (answer ?? '').trim().slice(0, 400)
  if (head.length < 8) return false
  return I_DONT_KNOW_RE.test(head)
}
