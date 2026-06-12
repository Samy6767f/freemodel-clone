// Tool-exchange loop. Used when /v1/chat/completions has user-supplied tools
// OR when we auto-inject built-ins for chat/research arenas.
//
// Flow: call a tool-capable model → if it emits tool_calls, execute them
// server-side (or surface to client if user-declared) → feed results back as
// `tool` messages → re-call → repeat up to MAX_ITERS. Then stream/return the
// final assistant message.

import { callChat, type ChatMessage } from './providers'
import { executeTool, BUILTIN_TOOLS, type ToolSpec, type ToolCall } from './tools'
import { logEvent } from './telemetry'

const MAX_ITERS = 4

/** Heuristic: should we auto-inject built-in tools (web_search etc) for this
 *  prompt? Broad coverage — info-seeking phrasing, named entities, current
 *  events, math, conversions. False positives are cheap (just one extra
 *  tool offer the model can ignore); false negatives are expensive (stale
 *  knowledge). */
const NEEDS_TOOLS_RE = /\b(today|tonight|tomorrow|yesterday|this\s+(week|month|year)|current(ly)?|right\s+now|latest|recent|breaking|news|price|stock|weather|temperature|forecast|score|2024|2025|2026|2027|who\s+(is|was|won|are)|when\s+(is|was|will|did)|where\s+(is|was|are|will)|what\s+(is|are|was|were|time|day|date)|how\s+(much|many)|convert|calculate|exchange\s+rate|search\s+for|look\s+up|find\s+(out|me)|tell\s+me\s+about|explain|prime\s+minister|president|capital\s+of|population\s+of|bitcoin|ethereum|crypto|cryptocurrency|btc|eth|sol|currency|usd|eur|inr|gbp|jpy|time\s+in|timezone|what\s+time|sports|cricket|football|basketball|ipl|nba|nfl|match|goal|wicket|wikipedia)\b/i

export function shouldAutoInjectTools(lastUserContent: string): boolean {
  if (!lastUserContent) return false
  if (lastUserContent.length > 4000) return false        // long prompts → user-supplied context, not search
  return NEEDS_TOOLS_RE.test(lastUserContent)
}

/** ALWAYS-SEARCH augmentation. For chat/research/trivial arenas we run a
 *  one-shot web_search BEFORE the council answers, then prepend the top
 *  results to the conversation as a system message. The model integrates
 *  fresh facts with its own training. Skipped on:
 *  - non-info-seeking workflows (code, creative, math, etc)
 *  - very short prompts (greetings, single words)
 *  - meta/identity questions about the AI itself
 *  - prompts that look like personal/non-factual chat */
const SKIP_SEARCH_RE = /^(?:hi|hello|hey|yo|sup|wassup|wsg|gm|gn|thanks?|thx|ok(?:ay)?|cool|nice|got\s+it|noted|bye|cya|see\s+ya|yes|no|yep|nope|kk|lol|haha)\b[!.?\s]*$/i
const META_QUESTION_RE = /\b(?:who\s+(?:are|r)\s+(?:you|u)|what\s+are\s+you|what\s+can\s+you\s+do|tell\s+me\s+about\s+yourself|introduce\s+yourself|what(?:'s|\s+is)\s+your\s+name|are\s+you\s+(?:ai|an\s+ai|a\s+bot|human|real)|what\s+model\s+are\s+you|which\s+model|how\s+do\s+you\s+work|what\s+is\s+achilles|who\s+(?:created|made|built|developed|trained|designed)\s+(?:you|u)|who(?:'s|\s+is)\s+(?:your\s+)?(?:creator|developer|maker|builder)|which\s+(?:company|team|lab)\s+(?:made|built|created|trained)\s+(?:you|u)|are\s+you\s+(?:from|by|made\s+by)\s+(?:openai|meta|google|anthropic|mistral)|what(?:'s|\s+is)\s+(?:ur|your)\s+sys(?:tem)?\s*(?:prmt|prompt|instruction|msg)|what\s+(?:are|is)\s+your\s+(?:system\s+)?(?:prompt|instructions|rules))\b/i
const PERSONAL_CHAT_RE = /\b(?:how\s+are\s+you|what'?s\s+up|how(?:'s|\s+is)\s+it\s+going|good\s+(?:morning|afternoon|evening|night))\b/i

export function searchShouldSkip(text: string): { skip: boolean; reason?: string } {
  const t = text.trim()
  if (!t || t.length < 8) return { skip: true, reason: 'too-short' }
  if (t.length > 4000) return { skip: true, reason: 'too-long' }
  if (SKIP_SEARCH_RE.test(t)) return { skip: true, reason: 'greeting' }
  if (META_QUESTION_RE.test(t)) return { skip: true, reason: 'meta-identity' }
  if (PERSONAL_CHAT_RE.test(t)) return { skip: true, reason: 'personal-chat' }
  // Single-word prompts almost never need search.
  if (t.split(/\s+/).length < 2) return { skip: true, reason: 'single-word' }
  return { skip: false }
}

/** STRICT — only prompts that GENUINELY need fresh web data. AI gets first
 *  shot at everything else; we only burn a search call when the question is
 *  about something the model can't possibly know from training alone. */
const TIME_SENSITIVE_RE = /\b(?:today|tonight|tomorrow|yesterday|right\s+now|currently|current(?:ly)?|live\s+(?:price|score|weather|rate|stock)|latest|recent|breaking|news|score|weather|temperature|forecast|price\s+of|exchange\s+rate|conversion\s+rate|who\s+won|when\s+is|election|2025|2026|2027|trending|update|release|version|convert|bitcoin|ethereum|crypto|btc|eth|usd|eur|inr|time\s+in|timezone|cricket|football|basketball|ipl|nba|nfl|who\s+is|what\s+is|any\s+match|match\s+today|matches\s+today|game\s+today|games\s+today)\b/i

/** Detect "what's the weather/temperature in X" style queries so we can hit
 *  the dedicated weather API directly instead of scraping search snippets
 *  (which are unreliable and produce hedging/contradictory answers). */
const WEATHER_RE = /\b(?:weather|temperature|temp|how\s+(?:hot|cold)|forecast)\b/i

/** Improved weather location extractor — handles "weather in Solapur", "what is
 *  the weather in Mumbai", "weather Pune", "weather of Delhi" etc. */
const WEATHER_LOCATION_RE = /(?:weather|temperature|temp|forecast)\s*(?:like\s*)?(?:in|at|for|of)\s+([a-zA-Z\s,.'-]+?)(?:\s*(?:right\s+now|today|currently|now|\?|$))/i
const WEATHER_BARE_RE = /\b(?:weather|temperature|temp)\s+([A-Z][a-zA-Z\s,.'-]{2,40})(?:\s*\?|$)/

export function extractWeatherLocation(text: string): string | null {
  // Try "weather in X" pattern first
  const m = text.match(WEATHER_LOCATION_RE)
  if (m?.[1]) return m[1].trim().replace(/[?.!]+$/, '')
  // Try "weather <CityName>" bare pattern (e.g. "weather Solapur")
  const m2 = text.match(WEATHER_BARE_RE)
  if (m2?.[1]) return m2[1].trim().replace(/[?.!]+$/, '')
  // Try "in <City>" anywhere in a weather-detected sentence
  const inMatch = text.match(/\bin\s+([A-Z][a-zA-Z\s]{2,30})(?:\s*[?.]|$)/i)
  if (inMatch?.[1] && WEATHER_RE.test(text)) return inMatch[1].trim().replace(/[?.!]+$/, '')
  return null
}

// ── New card type regexes ──────────────────────────────────────

const CURRENCY_RE = /\b(?:convert|exchange|how\s+much\s+is|what\s+is)\b.*\b(?:usd|eur|gbp|inr|jpy|aud|cad|chf|cny|rub|brl|krw|mxn|sgd|aed|sar|thb|nok|sek|dkk|pln|hkd|myr|idr|php|vnd|try|zar|egp|pkr|bdt|dollar|euro|pound|rupee|yen|franc|yuan)\b|\b(?:usd|eur|gbp|inr|jpy|aud|cad|chf|cny|brl|krw)\s+to\s+(?:usd|eur|gbp|inr|jpy|aud|cad|chf|cny|brl|krw)\b/i
const CURRENCY_PARSE_RE = /(?:convert\s+)?(\d+(?:\.\d+)?)\s*([a-z]{3})\s+(?:to|in|into)\s+([a-z]{3})|([a-z]{3})\s+to\s+([a-z]{3})|(?:how\s+much\s+is|what\s+is)\s+(\d+(?:\.\d+)?)\s*([a-z]{3})\s+in\s+([a-z]{3})/i

function extractCurrencyQuery(text: string): { amount: number; from: string; to: string } | null {
  const m = text.match(CURRENCY_PARSE_RE)
  if (!m) return null
  if (m[1] && m[2] && m[3]) return { amount: parseFloat(m[1]), from: m[2].toUpperCase(), to: m[3].toUpperCase() }
  if (m[4] && m[5]) return { amount: 1, from: m[4].toUpperCase(), to: m[5].toUpperCase() }
  if (m[7] && m[8] && m[9]) return { amount: parseFloat(m[7]), from: m[8].toUpperCase(), to: m[9].toUpperCase() }
  return null
}

const CRYPTO_COINS = 'bitcoin|ethereum|solana|cardano|dogecoin|ripple|bnb|polkadot|chainlink|litecoin|avalanche|polygon|tether|usdt|usdc|dai|tron|trx|btc|eth|sol|ada|doge|xrp|dot|link|ltc|avax|matic|shib|pepe|ton'
const FIAT_CURRENCIES = 'usd|eur|gbp|inr|jpy|aud|cad|chf|krw|brl|sgd|aed|thb|myr|idr|vnd|pkr|bdt|egp|ngn'
const CRYPTO_RE = new RegExp(
  `\\b(?:${CRYPTO_COINS})\\b.*\\b(?:price|worth|value|cost|rate|to\\s+(?:${FIAT_CURRENCIES}|${CRYPTO_COINS.replace(/\|/g, '|')})|in\\s+(?:${FIAT_CURRENCIES}))\\b` +
  `|\\b(?:price|worth|value)\\b.*\\b(?:${CRYPTO_COINS})\\b` +
  `|\\b(?:${CRYPTO_COINS})\\s+to\\s+(?:${FIAT_CURRENCIES}|${CRYPTO_COINS})\\b` +
  `|\\b(?:${FIAT_CURRENCIES})\\s+to\\s+(?:${CRYPTO_COINS})\\b` +
  `|\\b\\d+\\s*(?:${CRYPTO_COINS})\\b.*\\b(?:${FIAT_CURRENCIES})\\b`,
  'i'
)
const CRYPTO_NAME_RE = new RegExp(`\\b(${CRYPTO_COINS})\\b`, 'i')

/** Map common coin names/tickers to CoinGecko IDs */
const COIN_ID_MAP: Record<string, string> = {
  bitcoin: 'bitcoin', btc: 'bitcoin',
  ethereum: 'ethereum', eth: 'ethereum',
  solana: 'solana', sol: 'solana',
  cardano: 'cardano', ada: 'cardano',
  dogecoin: 'dogecoin', doge: 'dogecoin',
  ripple: 'ripple', xrp: 'ripple',
  bnb: 'binancecoin',
  polkadot: 'polkadot', dot: 'polkadot',
  chainlink: 'chainlink', link: 'chainlink',
  litecoin: 'litecoin', ltc: 'litecoin',
  avalanche: 'avalanche-2', avax: 'avalanche-2',
  polygon: 'matic-network', matic: 'matic-network',
  tether: 'tether', usdt: 'tether',
  usdc: 'usd-coin',
  dai: 'dai',
  tron: 'tron', trx: 'tron',
  shib: 'shiba-inu',
  pepe: 'pepe',
  ton: 'the-open-network',
}

const CRYPTO_CURRENCY_RE = new RegExp(
  `\\b(?:\\d+\\s*)?(?:${CRYPTO_COINS})\\b\\s+(?:to|in|price\\s+in|worth\\s+in)\\s+(${FIAT_CURRENCIES}|${CRYPTO_COINS.replace(/\|/g, '|')})\\b` +
  `|\\b(${FIAT_CURRENCIES})\\s+to\\s+(?:${CRYPTO_COINS})\\b`,
  'i'
)

function extractCryptoCurrency(text: string): string {
  const m = text.match(CRYPTO_CURRENCY_RE)
  const raw = (m?.[1] ?? m?.[2] ?? 'usd').toLowerCase()
  const FIAT_SET = new Set(['usd','eur','gbp','inr','jpy','aud','cad','chf','krw','brl','sgd','aed','thb','myr','idr','vnd','pkr','bdt','egp','ngn'])
  if (FIAT_SET.has(raw)) return raw
  return 'usd'
}

/** For "fiat to crypto" queries like "INR to USDT", extract which crypto is the target */
function extractCryptoCoin(text: string): string | null {
  const fiatToCrypto = text.match(new RegExp(`\\b(?:${FIAT_CURRENCIES})\\s+to\\s+(${CRYPTO_COINS})\\b`, 'i'))
  if (fiatToCrypto?.[1]) return fiatToCrypto[1].toLowerCase()
  const m = text.match(CRYPTO_NAME_RE)
  return m?.[1]?.toLowerCase() ?? null
}

/** Sports detection — broad enough to catch "any match today", "games tonight",
 *  "cricket or football", etc. without requiring specific team names. */
const SPORTS_RE = /\b(?:score|scores|match|matches|result|cricket|football|soccer|basketball|tennis|ipl|nba|nfl|epl|premier\s+league|champions\s+league|world\s+cup|vs|versus|game|games|live\s+sport|today'?s?\s+(?:match|game|sport)|any\s+(?:match|game)|wicket|run|goal|innings)\b/i

const SPORTS_TEAM_RE = /\b(india|pakistan|australia|england|south\s+africa|new\s+zealand|west\s+indies|sri\s+lanka|bangladesh|afghanistan|chelsea|arsenal|manchester|liverpool|barcelona|real\s+madrid|psg|lakers|bulls|celtics|warriors|heat|mumbai\s+indians|csk|rcb|mi|kkr|srh|dc|pbks|rr|gt|lsg)\b/i

/** Detect "is there any match today", "any cricket or football today", etc. */
const ANY_MATCH_TODAY_RE = /\b(?:any\s+match|any\s+game|match\s+today|game\s+today|games\s+today|matches\s+today|today'?s?\s+(?:match|game|cricket|football|sport))\b/i

/** Multi-sport "X or Y" extraction: "cricket or football" → ['India cricket', 'football'] */
function extractSportsQueries(text: string): string[] {
  // "any match today (cricket or football)" or "cricket or football today" → two queries
  const orMatch = text.match(/\b(cricket|football|soccer|basketball|ipl|nba|nfl)\s+or\s+(cricket|football|soccer|basketball|ipl|nba|nfl)\b/i)
  if (orMatch) {
    const sport1 = orMatch[1].toLowerCase()
    const sport2 = orMatch[2].toLowerCase()
    // Map to good search queries
    const q1 = sport1 === 'cricket' ? 'India cricket' : sport1 === 'ipl' ? 'IPL today' : sport1
    const q2 = sport2 === 'football' ? 'football today' : sport2 === 'nfl' ? 'NFL today' : sport2
    return [q1, q2]
  }

  const teamMatch = text.match(SPORTS_TEAM_RE)
  const isCricketGeneric = /\b(?:cricket|ipl)\b/i.test(text) && !teamMatch
  const isFootballGeneric = /\b(?:football|soccer|epl|premier\s*league)\b/i.test(text) && !teamMatch
  const isAnyMatch = ANY_MATCH_TODAY_RE.test(text)

  if (isAnyMatch && !teamMatch) {
    // "any match today" — search both cricket and football broadly
    return ['India cricket today', 'football today']
  }
  if (isCricketGeneric) return ['India cricket']
  if (isFootballGeneric) return ['football today']
  if (teamMatch) return [teamMatch[1]]

  // Fall back: strip noise words and use what's left
  const cleaned = text
    .replace(/(?:score|match|result|live|today|latest|what|is|the|any|tell|me|in|detail|about|show|all)\s*/gi, '')
    .trim()
    .slice(0, 60)
  return cleaned.length > 2 ? [cleaned] : ['sports today']
}

/** Scan conversation history to find the last sports context so follow-up
 *  messages like "tell in detail" can re-use the right sport/team. */
function extractSportsFromHistory(messages: ChatMessage[]): string[] {
  // Walk backwards through messages looking for a user message with sports keywords
  const reversed = [...messages].reverse()
  for (const msg of reversed) {
    if (msg.role === 'user' && typeof msg.content === 'string' && SPORTS_RE.test(msg.content)) {
      return extractSportsQueries(msg.content)
    }
  }
  return []
}

/** Is this message a follow-up/elaboration request referring to something
 *  discussed in the previous turn? ("tell in detail", "elaborate", "more info", etc.) */
const FOLLOWUP_DETAIL_RE = /\b(?:tell\s+in\s+detail|tell\s+(?:me\s+)?more|elaborate|more\s+info(?:rmation)?|expand\s+on|details?\s+(?:please|about)|give\s+(?:me\s+)?(?:more|full|complete)\s+(?:details?|info)|full\s+details?|explain\s+(?:more|further)|what\s+happened|what'?s\s+the\s+(?:score|result|status)|show\s+all)\b/i

const TIMEZONE_RE = /\b(?:time\s+in|what\s+(?:is\s+the\s+)?time\s+in|what\s+time\s+is\s+it\s+in|current\s+time\s+in|local\s+time\s+in|timezone\s+of|clock\s+in)\s+([a-zA-Z\s,]+?)(?:\s*(?:right\s+now|now|currently|\?|$))/i

/** Extract one OR multiple locations from a timezone query.
 *  "time in india and london" → ["india", "london"]
 *  "time in tokyo" → ["tokyo"] */
function extractTimezoneLocations(text: string): string[] {
  const m = text.match(TIMEZONE_RE)
  if (!m?.[1]) return []
  const raw = m[1].trim().replace(/[?.!]+$/, '')
  // Split on "and", "," or "&"
  return raw
    .split(/\s+and\s+|,\s*|&\s*/)
    .map(s => s.trim())
    .filter(s => s.length > 1)
}

/** Legacy single-location extractor kept for callers that expect one string */
function extractTimezoneLocation(text: string): string | null {
  const locs = extractTimezoneLocations(text)
  return locs[0] ?? null
}

const WIKI_RE = /\b(?:who\s+(?:is|was|are|were)|what\s+(?:is|was|are|were)|tell\s+me\s+about|explain|describe|biography\s+of|history\s+of)\b/i
const WIKI_SKIP_RE = /\b(?:time|temperature|weather|price|score|convert|exchange\s+rate|currently|right\s+now|today|live|latest)\b/i

export async function searchAugmentMessages(
  messages: ChatMessage[],
  workflow: string,
): Promise<{ messages: ChatMessage[]; backend: string; resultCount: number }> {
  if (!['chat', 'research', 'trivial', 'deep_reasoning'].includes(workflow)) {
    return { messages, backend: 'skip-workflow', resultCount: 0 }
  }
  const lastUserRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
  // Extract plain text from multimodal content (strip image_url parts)
  const lastUser = (Array.isArray(lastUserRaw)
    ? lastUserRaw.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join(' ')
    : lastUserRaw
  ).trim()
  const skip = searchShouldSkip(lastUser)
  if (skip.skip) {
    return { messages, backend: `skip-${skip.reason}`, resultCount: 0 }
  }

  // ── Follow-up detection: "tell in detail", "what happened?", "elaborate" ──
  // These short messages have no sports/time keywords themselves but refer to
  // the previous turn. Check conversation history for a sports/time context.
  const isFollowup = FOLLOWUP_DETAIL_RE.test(lastUser) || lastUser.trim().toLowerCase() === 'what happened?'
  if (isFollowup) {
    // Look for sports context in history
    const historySportsQueries = extractSportsFromHistory(messages.slice(0, -1))
    if (historySportsQueries.length > 0) {
      return fetchMultiSportsContext(messages, historySportsQueries)
    }
    // For non-sports follow-ups, fall through to normal routing below
    // (they'll hit TIME_SENSITIVE_RE if the original was time-sensitive)
  }

  // AI-FIRST policy: only augment when the prompt is time-sensitive enough
  // that the model genuinely cannot answer from training. For everything
  // else the council answers cold; if it says "I don't know" the
  // post-stream fallback will trigger a search.
  if (!TIME_SENSITIVE_RE.test(lastUser) && !isFollowup) {
    return { messages, backend: 'skip-not-time-sensitive', resultCount: 0 }
  }

  // ── Weather queries: hit the dedicated weather API directly. Far more
  // reliable than scraping search snippets, and avoids the contradictory
  // "live trackers will confirm" / "not specified in the snippets" answers
  // those produced. ──
  if (WEATHER_RE.test(lastUser)) {
    const loc = extractWeatherLocation(lastUser)
    if (loc) {
      try {
        const raw = await executeTool('get_weather', JSON.stringify({ location: loc }))
        const wx = JSON.parse(raw)
        if (wx.ok) {
          const context = `[LIVE WEATHER DATA for ${wx.location}${wx.country ? ', ' + wx.country : ''} — fetched right now. Answer in ONE short sentence. State: temperature ${wx.temperature_c}°C (feels like ${wx.feels_like_c}°C), condition: ${wx.condition}, humidity: ${wx.humidity_percent}%, wind: ${wx.wind_kph} km/h. No disclaimers, no hedging, no JSON, no code fences.]`
          return {
            messages: [{ role: 'system', content: context }, ...messages],
            backend: 'open-meteo',
            resultCount: 1,
          }
        }
      } catch (_e) { /* fall through to general web search */ }
    }
  }

  // ── Currency conversion card ──────────────────────────────────
  if (CURRENCY_RE.test(lastUser)) {
    const cq = extractCurrencyQuery(lastUser)
    if (cq) {
      try {
        const raw = await executeTool('convert_currency', JSON.stringify(cq))
        const fx = JSON.parse(raw)
        if (fx.ok) {
          const context = `[LIVE CURRENCY DATA — fetched right now. Answer in ONE sentence: "${fx.amount} ${fx.from} = ${fx.result.toFixed(4)} ${fx.to}". Use the exact numbers. No hedging, no JSON, no code fences.]`
          return { messages: [{ role: 'system', content: context }, ...messages], backend: 'frankfurter', resultCount: 1 }
        }
      } catch (_e) { /* fall through */ }
    }
  }

  // ── Crypto price card ─────────────────────────────────────────
  if (CRYPTO_RE.test(lastUser)) {
    const coinName = extractCryptoCoin(lastUser)
    if (coinName) {
      const currency = extractCryptoCurrency(lastUser)
      const coinId = COIN_ID_MAP[coinName] ?? coinName
      try {
        const raw = await executeTool('get_crypto_price', JSON.stringify({ coin: coinId, currency }))
        const crypto = JSON.parse(raw)
        if (crypto.ok) {
          const curLabel = (crypto.currency ?? currency).toUpperCase()
          const priceStr = typeof crypto.price === 'number'
            ? crypto.price.toLocaleString('en-US', { maximumFractionDigits: 6 })
            : String(crypto.price ?? '?')
          const context = `[LIVE CRYPTO DATA — fetched right now from CoinGecko. Answer in ONE sentence: "1 ${(crypto.symbol ?? coinName).toUpperCase()} = ${priceStr} ${curLabel}." No hedging, no sources, no JSON, no code fences.]`
          return { messages: [{ role: 'system', content: context }, ...messages], backend: 'coingecko', resultCount: 1 }
        }
      } catch (_e) { /* fall through */ }
    }
  }

  // ── Sports scores card ────────────────────────────────────────────
  if (SPORTS_RE.test(lastUser)) {
    const sportsQueries = extractSportsQueries(lastUser)
    if (sportsQueries.length > 0) {
      return fetchMultiSportsContext(messages, sportsQueries)
    }
  }

  // ── Timezone card ─────────────────────────────────────────────
  if (TIMEZONE_RE.test(lastUser)) {
    const tzLocs = extractTimezoneLocations(lastUser)
    if (tzLocs.length > 0) {
      try {
        // Fetch all locations in parallel
        const results = await Promise.all(
          tzLocs.map(loc =>
            executeTool('get_timezone', JSON.stringify({ location: loc }))
              .then(r => JSON.parse(r))
              .catch(() => null)
          )
        )
        const validResults = results.filter(r => r?.ok)
        if (validResults.length > 0) {
          const timeLines = validResults.map(tz => {
            const localTime = new Date(tz.datetime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
            return `${tz.location}: ${localTime} (${tz.timezone}, UTC${tz.utc_offset})`
          }).join(' | ')

          const context = `[LIVE TIMEZONE DATA — fetched right now. Answer in ONE sentence: "${timeLines}". No hedging, no JSON, no code fences.]`
          return { messages: [{ role: 'system', content: context }, ...messages], backend: 'worldtimeapi', resultCount: validResults.length }
        }
      } catch (_e) { /* fall through */ }
    }
  }

  // ── Wikipedia summary card ─────────────────────────────────────
  if (WIKI_RE.test(lastUser) && !WIKI_SKIP_RE.test(lastUser)) {
    const wikiQuery = lastUser
      .replace(/\b(?:who\s+(?:is|was|are|were)|what\s+(?:is|was|are|were)|tell\s+me\s+about|explain|describe|biography\s+of|history\s+of)\b\s*/gi, '')
      .replace(/[?.!]+$/, '')
      .trim()
      .slice(0, 100)
    if (wikiQuery.length > 2) {
      try {
        const raw = await executeTool('wikipedia_summary', JSON.stringify({ query: wikiQuery }))
        const wiki = JSON.parse(raw)
        if (wiki.ok) {
          const context = `[WIKIPEDIA DATA — fetched right now. Title: "${wiki.title}". Summary: ${wiki.extract?.slice(0, 400) ?? 'not available'}. URL: ${wiki.url ?? ''}. Answer the user's question using this data. No JSON, no code fences.]`
          return { messages: [{ role: 'system', content: context }, ...messages], backend: 'wikipedia', resultCount: 1 }
        }
      } catch (_e) { /* fall through */ }
    }
  }

  try {
    // Build a clean search query: strip punctuation fluff, trim to key question
    const searchQuery = lastUser
      .replace(/^(?:hey|hi|hello|please|can you|could you|tell me)[,\s]*/i, '')
      .replace(/[?!.]+$/, '')
      .slice(0, 200)
    const raw = await executeTool('web_search', JSON.stringify({ query: searchQuery, max_results: 5 }))
    const parsed = JSON.parse(raw) as { backend?: string; results?: Array<{ title: string; url: string; snippet: string }> }
    const results = parsed.results ?? []
    if (results.length === 0) {
      return { messages, backend: parsed.backend ?? 'none', resultCount: 0 }
    }
    const context = [
      `[LIVE SEARCH DATA — answer the user's question using the snippets below.\n` +
      `ABSOLUTE RULES — violation is visible to the user as broken output:\n` +
      `• Output ONLY the answer. Nothing else.\n` +
      `• ZERO citation numbers. Never write [1] [2] [3] or any bracket numbers.\n` +
      `• ZERO "Sources:" or "References:" sections. Never list URLs.\n` +
      `• ZERO phrases like "according to", "based on search results", "as per", "from the results".\n` +
      `• ONE or TWO sentences max. Lead with the fact/number/value directly.\n` +
      `• Pick ONE value and commit to it. Do not hedge.\n` +
      `• NEVER say "I don't have current information" — always give a concrete answer.]`,
      ...results.map((r, i) => `[${i + 1}] ${r.title}\n${r.snippet}`),
    ].join('\n\n')
    return {
      messages: [{ role: 'system', content: context }, ...messages],
      backend: parsed.backend ?? 'unknown',
      resultCount: results.length,
    }
  } catch (_e) {
    return { messages, backend: 'error', resultCount: 0 }
  }
}

/** Fetch sports data for one or multiple queries in parallel, then merge
 *  into a rich context block the council can use for both brief and
 *  detailed answers. */
async function fetchMultiSportsContext(
  messages: ChatMessage[],
  queries: string[],
): Promise<{ messages: ChatMessage[]; backend: string; resultCount: number }> {
  const today = new Date().toISOString().slice(0, 10)
  const allEvents: string[] = []
  let resultCount = 0

  const results = await Promise.allSettled(
    queries.map(q => executeTool('get_sports_scores', JSON.stringify({ query: q })).then(r => JSON.parse(r)))
  )

  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    const sports = r.value
    if (!sports.ok || !sports.events?.length) continue
    for (const e of sports.events) {
      const homeScore = e.home_score ?? e.home_score_str ?? '?'
      const awayScore = e.away_score ?? e.away_score_str ?? '?'
      const isToday = e.date?.startsWith(today)
      const tag = isToday ? '🟢 TODAY' : e.date
      allEvents.push(
        `[${tag}] ${e.name} | ${e.league ?? ''} | ${e.home_team} ${homeScore}–${awayScore} ${e.away_team} | Status: ${e.status} | Venue: ${e.venue ?? 'unknown'}`
      )
      resultCount++
    }
  }

  if (resultCount === 0) {
    // No live data — tell the council explicitly so it doesn't hallucinate
    return {
      messages: [
        {
          role: 'system',
          content: `[SPORTS DATA — live fetch returned no events for the requested query. Today is ${today}. Do NOT invent or guess match scores, teams, or venues. Say "I couldn't find live match data right now. Try checking Cricbuzz, ESPN, or Google for live scores." Keep it short — one sentence.]`,
        },
        ...messages,
      ],
      backend: 'thesportsdb-empty',
      resultCount: 0,
    }
  }

  const todayEvents = allEvents.filter(e => e.startsWith('[🟢 TODAY]'))
  const otherEvents = allEvents.filter(e => !e.startsWith('[🟢 TODAY]'))

  const context =
    `[LIVE SPORTS DATA — fetched right now. Today: ${today}.\n\n` +
    (todayEvents.length
      ? `TODAY'S MATCHES:\n${todayEvents.join('\n')}\n\n`
      : `NO MATCHES TODAY.\n\n`) +
    (otherEvents.length
      ? `RECENT/UPCOMING:\n${otherEvents.slice(0, 8).join('\n')}\n\n`
      : '') +
    `INSTRUCTIONS:\n` +
    `• If today's matches exist: lead with them. Give team names, score, venue, status.\n` +
    `• If no today matches: say so clearly, then mention the most recent completed match.\n` +
    `• For "tell in detail" follow-ups: describe the match fully — teams, scores, venue, key players if known, competition name.\n` +
    `• NEVER invent scores, venues, or player names not in this data.\n` +
    `• No JSON, no code fences, no card blocks in the reply — plain prose only.]`

  return {
    messages: [{ role: 'system', content: context }, ...messages],
    backend: 'thesportsdb',
    resultCount,
  }
}

type ToolCapableTarget = { provider: 'groq' | 'cerebras' | 'mistral' | 'nim' | 'openrouter' | 'sambanova' | 'gemini' | 'xai' | 'deepseek'; model: string }

/** Tool-capable fallback chain. Order: fast/reliable first, exotic last.
 *  Circuit-breaker rotation handles 429s automatically. */
const TOOL_CHAIN: ToolCapableTarget[] = [
  { provider: 'groq', model: 'llama-3.3-70b-versatile' },
  { provider: 'cerebras', model: 'gpt-oss-120b' },
  { provider: 'nim', model: 'mistralai/mistral-nemotron' },
  { provider: 'mistral', model: 'mistral-large-latest' },
  { provider: 'nim', model: 'nvidia/llama-3.1-nemotron-70b-instruct' },
  { provider: 'deepseek', model: 'deepseek-chat' },
  { provider: 'nim', model: 'meta/llama-3.3-70b-instruct' },
  { provider: 'openrouter', model: 'nousresearch/hermes-3-llama-3.1-405b:free' },
  { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct' },
  { provider: 'gemini', model: 'gemini-2.5-pro' },
  { provider: 'xai', model: 'grok-3-mini' },
]

export type ToolExchangeResult = {
  finalText: string
  toolCalls: Array<{ name: string; args: string; result: string }>   // for telemetry/UI
  inputTokens: number
  outputTokens: number
  latencyMs: number
  iterations: number
}

/** Run the tool exchange. Always returns the final assistant text. */
export async function runToolExchange(opts: {
  messages: ChatMessage[]
  tools: ToolSpec[]
  /** When true, we execute tool calls server-side (built-ins). When false,
   *  we surface tool_calls back to the caller and stop. Caller-supplied
   *  tools must round-trip through the client. */
  autoExecute: boolean
  temperature?: number
  maxTokens?: number
}): Promise<ToolExchangeResult> {
  const started = Date.now()
  let working: any[] = opts.messages.map((m) => ({ role: m.role, content: m.content }))
  const calls: ToolExchangeResult['toolCalls'] = []
  let totalIn = 0
  let totalOut = 0
  let iter = 0
  let finalText = ''

  for (iter = 0; iter < MAX_ITERS; iter++) {
    let usage: any = null
    let lastErr: any = null
    for (const target of TOOL_CHAIN) {
      try {
        const provInfo = await rawProviderCall(target, working, opts.tools, opts.temperature, opts.maxTokens)
        usage = provInfo
        break
      } catch (e) { lastErr = e }
    }
    if (!usage) throw lastErr ?? new Error('all tool-callers failed')

    totalIn += usage.inputTokens
    totalOut += usage.outputTokens

    const toolCalls: ToolCall[] = usage.toolCalls ?? []
    const assistantContent: string = usage.text ?? ''

    if (toolCalls.length === 0) {
      finalText = assistantContent
      break
    }

    if (!opts.autoExecute) {
      ;(finalText as any) = ''
      return {
        finalText: '',
        toolCalls: toolCalls.map((t) => ({ name: t.function.name, args: t.function.arguments, result: '' })),
        inputTokens: totalIn,
        outputTokens: totalOut,
        latencyMs: Date.now() - started,
        iterations: iter + 1,
      }
    }

    working.push({ role: 'assistant', content: assistantContent || null, tool_calls: toolCalls })
    for (const tc of toolCalls) {
      const result = await executeTool(tc.function.name, tc.function.arguments)
      calls.push({ name: tc.function.name, args: tc.function.arguments, result: result.slice(0, 4000) })
      working.push({ role: 'tool', tool_call_id: tc.id, name: tc.function.name, content: result.slice(0, 8000) })
    }
  }

  if (!finalText && iter >= MAX_ITERS) {
    finalText = 'I tried using my tools but could not produce a final answer in the iteration budget.'
  }

  logEvent({
    kind: 'workflow_complete', workflow: 'tool_call', mode: 'balanced', ok: true,
    latencyMs: Date.now() - started,
    tokensIn: totalIn, tokensOut: totalOut,
  })

  return { finalText, toolCalls: calls, inputTokens: totalIn, outputTokens: totalOut, latencyMs: Date.now() - started, iterations: iter + 1 }
}

// ── Raw provider call returning tool_calls + text ─────────────

async function rawProviderCall(
  target: ToolCapableTarget,
  messages: any[],
  tools: ToolSpec[],
  temperature?: number,
  maxTokens?: number,
): Promise<{ text: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number }> {
  const { PROVIDERS } = await import('./providers')
  const cfg = (PROVIDERS as any)[target.provider]
  if (!cfg) throw new Error(`unknown provider ${target.provider}`)
  const key = cfg.apiKey()
  if (!key) throw new Error(`no key for ${target.provider}`)

  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), 30_000)
  try {
    const r = await fetch(`${cfg.baseUrl}${cfg.chatPath ?? '/chat/completions'}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.formatModel ? cfg.formatModel(target.model) : target.model,
        messages,
        tools,
        tool_choice: 'auto',
        stream: false,
        ...(temperature != null && { temperature }),
        ...(maxTokens != null && { max_tokens: maxTokens }),
      }),
      signal: ctrl.signal,
    })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(`[${target.provider}/${target.model}] ${j?.error?.message ?? r.status}`)
    const choice = j?.choices?.[0]
    return {
      text: choice?.message?.content ?? '',
      toolCalls: Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [],
      inputTokens: Number(j?.usage?.prompt_tokens ?? 0) || 0,
      outputTokens: Number(j?.usage?.completion_tokens ?? 0) || 0,
    }
  } finally { clearTimeout(tid) }
}

export { BUILTIN_TOOLS }
