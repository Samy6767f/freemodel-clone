// Built-in server-side tools the council can call autonomously.
//
// All tools follow the OpenAI tool-calling shape — when the upstream model
// emits a `tool_calls` array we look the function up here, execute it,
// shove the result back into the conversation as a `tool` role message,
// and re-call the model so it can produce the final user-visible answer.
//
// Web search is a 5-tier free chain. If one backend 5xxs, 429s, returns
// empty results, or is unconfigured, we silently advance to the next so
// the user never sees a broken answer just because Tavily is down.

import { env } from './env'

export type ToolSpec = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }   // JSON string per OpenAI spec
}

/** Built-in tool schemas. These are auto-injected on chat / research arenas
 *  when the user hasn't supplied their own `tools` array — gives the model
 *  the option to web-search, do math, or look up the date without the
 *  caller having to declare them. */
export const BUILTIN_TOOLS: ToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for current information. Use this when the user asks about recent events, today\'s date, current prices, latest news, or any time-sensitive fact you are not certain about.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query. Be specific.' },
          max_results: { type: 'integer', description: 'How many results to return (1-10). Default 5.', default: 5 },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the current real-time weather (temperature, conditions, wind, humidity) for a city or place. ALWAYS use this — not web_search — for any question about current weather, current temperature, or forecast for a specific location. Returns exact live values from a weather API.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'City name, optionally with country/state, e.g. "Nagpur" or "Nagpur, India"' },
        },
        required: ['location'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'current_time',
      description: 'Get the current UTC date and time. Use this whenever the user asks "what time is it", "what\'s today\'s date", or anything date-relative.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: 'Evaluate a math expression. Supports +, -, *, /, parentheses, **, % and common functions (sqrt, sin, cos, log, abs, pow, min, max). Use for any arithmetic — do not compute by hand.',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: 'Math expression, e.g. "2 + 2 * sqrt(16)"' } },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'convert_currency',
      description: 'Convert an amount from one currency to another using live exchange rates. Use for "convert X USD to INR", "how much is 100 EUR in JPY", etc.',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number', description: 'Amount to convert' },
          from: { type: 'string', description: 'Source currency code, e.g. "USD"' },
          to: { type: 'string', description: 'Target currency code, e.g. "INR"' },
        },
        required: ['amount', 'from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_crypto_price',
      description: 'Get the current price of a cryptocurrency. Use for "what is the price of bitcoin", "ethereum price", "BTC price in USD", etc.',
      parameters: {
        type: 'object',
        properties: {
          coin: { type: 'string', description: 'Coin id or name, e.g. "bitcoin", "ethereum", "solana"' },
          currency: { type: 'string', description: 'Target currency, e.g. "usd", "inr". Default "usd".' },
        },
        required: ['coin'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_sports_scores',
      description: 'Get live or recent sports scores for a team or sport. Use for "cricket score", "IPL score today", "football live scores", "NBA game score", etc.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Team name or sport name, e.g. "India cricket", "Chelsea football", "Lakers basketball"' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_timezone',
      description: 'Get the current local time in any city or timezone. Use for "what time is it in Tokyo", "current time in New York", "time in London right now".',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'City name or timezone, e.g. "Tokyo", "New York", "America/New_York"' },
        },
        required: ['location'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'wikipedia_summary',
      description: 'Get a Wikipedia summary card for a person, place, concept, or thing. Use for "who is Nikola Tesla", "what is quantum computing", "tell me about the Eiffel Tower".',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Name or topic to look up, e.g. "Nikola Tesla", "quantum computing"' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description: 'Generate an image from a text prompt using NVIDIA NIM. Use this whenever the user asks you to "generate", "draw", "create", "make", or "show" an image or picture of something. Returns a markdown image tag the user can see.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Detailed description of the image to generate.' },
          width:  { type: 'integer', description: 'Image width in pixels (default 1024).', default: 1024 },
          height: { type: 'integer', description: 'Image height in pixels (default 1024).', default: 1024 },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_execute',
      description: 'Run a snippet of code in an isolated sandbox and return real stdout/stderr. Use this whenever the user asks you to "run", "execute", or "test" code, or asks "what does this print" / "what is the output" — do NOT fabricate output yourself. Supports python, javascript, typescript, ruby, go, rust, java, c, cpp, csharp, php, bash, and more.',
      parameters: {
        type: 'object',
        properties: {
          language: { type: 'string', description: 'Language of the code, e.g. "python", "javascript", "bash"' },
          code: { type: 'string', description: 'The full source code to run' },
          stdin: { type: 'string', description: 'Optional input to feed the program on stdin' },
        },
        required: ['language', 'code'],
      },
    },
  },
]

// ── Web search backends ───────────────────────────────────────

type SearchHit = { title: string; url: string; snippet: string }

async function fetchJson(url: string, init?: RequestInit, timeoutMs = 8000): Promise<any> {
  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally { clearTimeout(tid) }
}

async function fetchText(url: string, init?: RequestInit, timeoutMs = 8000): Promise<string> {
  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.text()
  } finally { clearTimeout(tid) }
}

async function searchTavily(query: string, n: number): Promise<SearchHit[]> {
  if (!env.tavilyApiKey) throw new Error('tavily: no key')
  const j = await fetchJson('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: env.tavilyApiKey,
      query,
      max_results: n,
      search_depth: 'basic',
      include_answer: false,
    }),
  })
  return (j?.results ?? []).slice(0, n).map((x: any) => ({
    title: String(x.title ?? ''),
    url: String(x.url ?? ''),
    snippet: String(x.content ?? '').slice(0, 400),
  }))
}

async function searchSearxng(query: string, n: number): Promise<SearchHit[]> {
  const base = (env.searxngUrl || 'https://searx.be').replace(/\/$/, '')
  const j = await fetchJson(`${base}/search?q=${encodeURIComponent(query)}&format=json`, {
    headers: { 'Accept': 'application/json', 'User-Agent': 'Achilles/1.0 (+search)' },
  })
  return (j?.results ?? []).slice(0, n).map((x: any) => ({
    title: String(x.title ?? ''),
    url: String(x.url ?? ''),
    snippet: String(x.content ?? '').slice(0, 400),
  }))
}

async function searchDuckDuckGo(query: string, n: number): Promise<SearchHit[]> {
  // DDG Instant Answer API first (lightweight, official). Then fall through
  // to the HTML scrape if that returns nothing useful.
  try {
    const j = await fetchJson(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`)
    const out: SearchHit[] = []
    if (j?.AbstractText) {
      out.push({ title: j.Heading ?? query, url: j.AbstractURL ?? '', snippet: String(j.AbstractText).slice(0, 400) })
    }
    for (const t of (j?.RelatedTopics ?? []).slice(0, n)) {
      if (t?.Text && t?.FirstURL) out.push({ title: t.Text.slice(0, 80), url: t.FirstURL, snippet: String(t.Text).slice(0, 400) })
    }
    if (out.length > 0) return out.slice(0, n)
  } catch (_e) { /* fall through to HTML */ }

  const html = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Achilles/1.0' },
  })
  const out: SearchHit[] = []
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && out.length < n) {
    const url = m[1].replace(/^\/\/duckduckgo\.com\/l\/\?uddg=/, '')
    out.push({
      title: m[2].replace(/<[^>]+>/g, '').trim(),
      url: decodeURIComponent(url.split('&')[0]),
      snippet: m[3].replace(/<[^>]+>/g, '').trim().slice(0, 400),
    })
  }
  return out
}

async function searchWikipedia(query: string, n: number): Promise<SearchHit[]> {
  // Open-search → titles → summary for each. Free, no key, but only Wikipedia.
  const titles = await fetchJson(`https://en.wikipedia.org/w/api.php?action=opensearch&limit=${n}&search=${encodeURIComponent(query)}&format=json&origin=*`)
  const names: string[] = Array.isArray(titles?.[1]) ? titles[1] : []
  const out: SearchHit[] = []
  for (const name of names.slice(0, n)) {
    try {
      const s = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`)
      out.push({
        title: String(s?.title ?? name),
        url: String(s?.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(name)}`),
        snippet: String(s?.extract ?? '').slice(0, 400),
      })
    } catch (_e) { /* skip missing pages */ }
  }
  return out
}

async function searchSerper(query: string, n: number): Promise<SearchHit[]> {
  if (!env.serperApiKey) throw new Error('serper: no key')
  const j = await fetchJson('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'X-API-KEY': env.serperApiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: query, num: n }),
  })
  return (j?.organic ?? []).slice(0, n).map((x: any) => ({
    title: String(x.title ?? ''),
    url: String(x.link ?? ''),
    snippet: String(x.snippet ?? '').slice(0, 400),
  }))
}

/** Run the 5-tier chain in order. First one to return ≥1 result wins.
 *  Errors and empty-results both advance the chain. */
async function webSearch(query: string, n = 5): Promise<{ backend: string; results: SearchHit[] }> {
  const chain: Array<[string, (q: string, n: number) => Promise<SearchHit[]>]> = [
    ['tavily',    searchTavily],
    ['searxng',   searchSearxng],
    ['duckduckgo', searchDuckDuckGo],
    ['wikipedia', searchWikipedia],
    ['serper',    searchSerper],
  ]
  for (const [name, fn] of chain) {
    try {
      const r = await fn(query, n)
      if (r.length > 0) return { backend: name, results: r }
    } catch (_e) { /* try next */ }
  }
  return { backend: 'none', results: [] }
}

// ── Weather (Open-Meteo, free, no key) ─────────────────────────

const WMO_CODES: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'fog', 48: 'depositing rime fog',
  51: 'light drizzle', 53: 'moderate drizzle', 55: 'dense drizzle',
  56: 'light freezing drizzle', 57: 'dense freezing drizzle',
  61: 'slight rain', 63: 'moderate rain', 65: 'heavy rain',
  66: 'light freezing rain', 67: 'heavy freezing rain',
  71: 'slight snow fall', 73: 'moderate snow fall', 75: 'heavy snow fall',
  77: 'snow grains',
  80: 'slight rain showers', 81: 'moderate rain showers', 82: 'violent rain showers',
  85: 'slight snow showers', 86: 'heavy snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with slight hail', 99: 'thunderstorm with heavy hail',
}

/** Map WMO weather codes to a small icon-key set the frontend WeatherCard
 *  understands (clear / partly-cloudy / cloudy / fog / drizzle / rain /
 *  snow / thunder). Keeps the icon set small and recognizable. */
function wmoIconKey(code: number): string {
  if (code === 0 || code === 1) return 'clear'
  if (code === 2) return 'partly-cloudy'
  if (code === 3) return 'cloudy'
  if (code === 45 || code === 48) return 'fog'
  if ([51, 53, 55, 56, 57].includes(code)) return 'drizzle'
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow'
  if ([95, 96, 99].includes(code)) return 'thunder'
  return 'cloudy'
}

export type DailyForecast = {
  date: string
  weekday: string
  icon: string
  condition: string
  high_c: number
  low_c: number
}

async function getWeather(location: string): Promise<{
  ok: boolean
  location?: string
  country?: string
  temperature_c?: number
  feels_like_c?: number
  condition?: string
  icon?: string
  humidity_percent?: number
  wind_kph?: number
  precipitation_chance_percent?: number
  is_day?: boolean
  observed_at?: string
  daily?: DailyForecast[]
  error?: string
}> {
  const loc = location.trim().slice(0, 120)
  if (!loc) return { ok: false, error: 'empty location' }

  // 1. Geocode the place name to lat/lon.
  const geo = await fetchJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc)}&count=1&language=en&format=json`,
    {}, 6000,
  ).catch(() => null)
  const place = geo?.results?.[0]
  if (!place) return { ok: false, error: `could not find location "${loc}"` }

  // 2. Fetch current weather + 8-day daily forecast for that lat/lon.
  const wx = await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day,precipitation_probability` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&forecast_days=8&timezone=auto`,
    {}, 6000,
  ).catch(() => null)
  const cur = wx?.current
  if (!cur) return { ok: false, error: 'weather API unavailable' }

  const daily: DailyForecast[] = (wx?.daily?.time ?? []).map((date: string, i: number) => {
    const code = wx.daily.weather_code[i]
    return {
      date,
      weekday: new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
      icon: wmoIconKey(code),
      condition: WMO_CODES[code] ?? 'unknown',
      high_c: Math.round(wx.daily.temperature_2m_max[i]),
      low_c: Math.round(wx.daily.temperature_2m_min[i]),
    }
  })

  return {
    ok: true,
    location: place.name,
    country: place.country,
    temperature_c: Math.round(cur.temperature_2m),
    feels_like_c: Math.round(cur.apparent_temperature),
    condition: WMO_CODES[cur.weather_code] ?? 'unknown',
    icon: wmoIconKey(cur.weather_code),
    humidity_percent: cur.relative_humidity_2m,
    wind_kph: Math.round(cur.wind_speed_10m),
    precipitation_chance_percent: cur.precipitation_probability ?? 0,
    is_day: cur.is_day === 1,
    observed_at: cur.time,
    daily,
  }
}



function safeCalc(expr: string): { result: number | string } {
  // Whitelist: digits, ops, parens, dot, comma, whitespace, named functions.
  const ALLOWED = /^[\d+\-*/().,\s%]+$|^[\d+\-*/().,\s%a-z_,]+$/i
  if (!ALLOWED.test(expr)) return { result: 'invalid expression' }
  // Replace known function names with Math.*; reject anything else.
  const FNS = ['sqrt','sin','cos','tan','log','log10','abs','pow','min','max','floor','ceil','round','exp','PI','E']
  let body = expr
  for (const fn of FNS) body = body.replace(new RegExp(`\\b${fn}\\b`, 'g'), `Math.${fn}`)
  // Reject anything still containing letters that aren't Math.
  if (/[a-zA-Z_]/.test(body.replace(/Math\.\w+/g, ''))) return { result: 'unsupported identifier' }
  // ** -> **, no eval flags. Run in Function constructor without globals.
  try {
    const fn = new Function('"use strict"; return (' + body + ')')
    const v = fn()
    if (typeof v === 'number' && Number.isFinite(v)) return { result: v }
    return { result: String(v).slice(0, 200) }
  } catch (e: any) {
    return { result: `calc error: ${e?.message ?? 'failed'}` }
  }
}

// ── Currency conversion (frankfurter.dev, free, no key) ────────

async function convertCurrency(amount: number, from: string, to: string): Promise<{
  ok: boolean; amount?: number; from?: string; to?: string; rate?: number; result?: number; error?: string
}> {
  from = from.toUpperCase().trim()
  to = to.toUpperCase().trim()
  if (!from || !to) return { ok: false, error: 'missing currency codes' }
  try {
    const j = await fetchJson(
      `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(from)}&symbols=${encodeURIComponent(to)}`,
      {}, 6000,
    )
    const rate = j?.rates?.[to]
    if (!rate) return { ok: false, error: `no rate found for ${from} → ${to}` }
    return { ok: true, amount, from, to, rate, result: Math.round(amount * rate * 10000) / 10000 }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'currency API error' }
  }
}

// ── Crypto price (CoinGecko free API, no key) ──────────────────

async function getCryptoPrice(coin: string, currency = 'usd'): Promise<{
  ok: boolean; coin?: string; symbol?: string; currency?: string; price?: number
  change_24h?: number; market_cap?: number; volume_24h?: number; error?: string
}> {
  const slug = coin.toLowerCase().trim()
  const cur = currency.toLowerCase().trim() || 'usd'
  try {
    const j = await fetchJson(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${encodeURIComponent(cur)}&ids=${encodeURIComponent(slug)}&order=market_cap_desc&per_page=1&page=1`,
      { headers: { 'Accept': 'application/json' } }, 8000,
    )
    const coin_data = j?.[0]
    if (!coin_data) {
      // Try searching by name/symbol
      const search = await fetchJson(
        `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(slug)}`,
        {}, 6000,
      )
      const match = search?.coins?.[0]
      if (!match) return { ok: false, error: `coin "${slug}" not found` }
      const j2 = await fetchJson(
        `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${encodeURIComponent(cur)}&ids=${encodeURIComponent(match.id)}&per_page=1&page=1`,
        {}, 8000,
      )
      const d2 = j2?.[0]
      if (!d2) return { ok: false, error: 'price data not available' }
      return { ok: true, coin: d2.name, symbol: d2.symbol?.toUpperCase(), currency: cur.toUpperCase(), price: d2.current_price, change_24h: d2.price_change_percentage_24h, market_cap: d2.market_cap, volume_24h: d2.total_volume }
    }
    return { ok: true, coin: coin_data.name, symbol: coin_data.symbol?.toUpperCase(), currency: cur.toUpperCase(), price: coin_data.current_price, change_24h: coin_data.price_change_percentage_24h, market_cap: coin_data.market_cap, volume_24h: coin_data.total_volume }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'crypto API error' }
  }
}

// ── Sports scores (TheSportsDB free tier) ──────────────────────

async function getSportsScores(query: string): Promise<{
  ok: boolean; query?: string; events?: Array<{
    id: string; name: string; sport: string; league: string
    home_team: string; away_team: string; home_score: string | null; away_score: string | null
    status: string; date: string; venue?: string
  }>; error?: string
}> {
  const q = query.trim().slice(0, 100)
  if (!q) return { ok: false, error: 'empty query' }
  const SPORTS_HEADERS = { 'Content-Type': 'application/json' }  // free tier key 123, no auth header needed
  try {
    // Search for team first
    const teamSearch = await fetchJson(
      `https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`,
      { headers: SPORTS_HEADERS }, 7000,
    )
    const team = teamSearch?.teams?.[0]
    if (team) {
      // Get last 5 events for this team
      const events = await fetchJson(
        `https://www.thesportsdb.com/api/v1/json/123/eventslast.php?id=${team.idTeam}`,
        { headers: SPORTS_HEADERS }, 7000,
      )
      const mapped = (events?.results ?? []).slice(0, 5).map((e: any) => ({
        id: e.idEvent,
        name: e.strEvent,
        sport: e.strSport,
        league: e.strLeague,
        home_team: e.strHomeTeam,
        away_team: e.strAwayTeam,
        home_score: e.intHomeScore,
        away_score: e.intAwayScore,
        status: e.strStatus ?? 'FT',
        date: e.dateEvent,
        venue: e.strVenue,
      }))
      if (mapped.length > 0) return { ok: true, query: team.strTeam, events: mapped }
    }
    // Fall back to event search
    const evSearch = await fetchJson(
      `https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent(q)}`,
      { headers: SPORTS_HEADERS }, 7000,
    )
    const evs = (evSearch?.event ?? []).slice(0, 5).map((e: any) => ({
      id: e.idEvent,
      name: e.strEvent,
      sport: e.strSport,
      league: e.strLeague,
      home_team: e.strHomeTeam,
      away_team: e.strAwayTeam,
      home_score: e.intHomeScore,
      away_score: e.intAwayScore,
      status: e.strStatus ?? '',
      date: e.dateEvent,
      venue: e.strVenue,
    }))
    if (evs.length > 0) return { ok: true, query: q, events: evs }
    return { ok: false, error: `no scores found for "${q}"` }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'sports API error' }
  }
}

// ── Timezone / local time (RapidAPI world-time-api3) ───────────

// Key is read from env only — no hardcoded fallback. Set RAPID_API_KEY in
// your deployment environment. Without it the get_timezone tool returns a
// configuration error rather than leaking a shared key.
const RAPIDAPI_KEY = env.rapidApiKey ?? ''

async function getTimezone(location: string): Promise<{
  ok: boolean; location?: string; timezone?: string; datetime?: string
  utc_offset?: string; abbreviation?: string; error?: string
}> {
  const loc = location.trim().slice(0, 100)
  if (!loc) return { ok: false, error: 'empty location' }
  if (!RAPIDAPI_KEY) return { ok: false, error: 'timezone: RAPID_API_KEY is not configured' }

  const RAPID_HEADERS = {
    'Content-Type': 'application/json',
    'x-rapidapi-host': 'world-time-api3.p.rapidapi.com',
    'x-rapidapi-key': RAPIDAPI_KEY,
  }

  try {
    // Try location-based lookup first (city name → timezone)
    // The API supports /timezone/{area}/{location} — we geocode via a city search
    // by fetching the full list and fuzzy-matching, same as before but via RapidAPI
    const listResp = await fetchJson(
      'https://world-time-api3.p.rapidapi.com/api/timezone',
      { headers: RAPID_HEADERS }, 7000,
    )
    // Response is an array of timezone strings like ["Africa/Abidjan", ...]
    const list: string[] = Array.isArray(listResp) ? listResp : (listResp?.timezones ?? [])

    const needle = loc.toLowerCase().replace(/\s+/g, '_')
    const match =
      list.find((tz) => tz.toLowerCase().includes(needle)) ??
      list.find((tz) => tz.toLowerCase().split('/').pop()?.includes(needle))

    if (!match) return { ok: false, error: `timezone not found for "${loc}"` }

    const tzPath = match.replace('/', '%2F')  // e.g. America%2FNew_York
    const j = await fetchJson(
      `https://world-time-api3.p.rapidapi.com/api/timezone/${tzPath}`,
      { headers: RAPID_HEADERS }, 7000,
    )
    if (!j?.datetime && !j?.dateTime) return { ok: false, error: 'no datetime returned' }

    // Normalise field names (API may return camelCase or snake_case)
    const datetime = j.datetime ?? j.dateTime ?? j.currentDateTime
    const utc_offset = j.utc_offset ?? j.utcOffset ?? j.rawOffset ?? ''
    const abbreviation = j.abbreviation ?? j.timeZoneAbbreviation ?? ''
    const timezone = j.timezone ?? j.timeZone ?? match

    return { ok: true, location: loc, timezone, datetime, utc_offset, abbreviation }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'timezone API error' }
  }
}

// ── Wikipedia summary (free, no key) ──────────────────────────

async function getWikipediaSummary(query: string): Promise<{
  ok: boolean; title?: string; description?: string; extract?: string
  thumbnail?: string; url?: string; error?: string
}> {
  const q = query.trim().slice(0, 150)
  if (!q) return { ok: false, error: 'empty query' }
  try {
    // Search for the best matching page title
    const search = await fetchJson(
      `https://en.wikipedia.org/w/api.php?action=opensearch&limit=1&search=${encodeURIComponent(q)}&format=json&origin=*`,
      {}, 6000,
    )
    const title = Array.isArray(search?.[1]) ? search[1][0] : null
    if (!title) return { ok: false, error: `no Wikipedia article found for "${q}"` }
    // Fetch rich summary
    const summary = await fetchJson(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      {}, 6000,
    )
    if (!summary?.extract) return { ok: false, error: 'no summary available' }
    return {
      ok: true,
      title: summary.title,
      description: summary.description,
      extract: summary.extract.slice(0, 500),
      thumbnail: summary.thumbnail?.source ?? null,
      url: summary.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
    }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Wikipedia API error' }
  }
}

// ── Tool executor — dispatch by name ──────────────────────────

export async function executeTool(name: string, argsJson: string): Promise<string> {
  let args: any = {}
  try { args = JSON.parse(argsJson || '{}') } catch (_e) { /* keep empty */ }
  switch (name) {
    case 'web_search': {
      const q = String(args.query ?? '').slice(0, 300)
      if (!q) return JSON.stringify({ error: 'empty query' })
      const n = Math.max(1, Math.min(10, Number(args.max_results ?? 5)))
      const r = await webSearch(q, n)
      return JSON.stringify({ backend: r.backend, results: r.results })
    }
    case 'get_weather': {
      const loc = String(args.location ?? '').slice(0, 120)
      if (!loc) return JSON.stringify({ ok: false, error: 'empty location' })
      const r = await getWeather(loc)
      return JSON.stringify(r)
    }
    case 'current_time': {
      const now = new Date()
      return JSON.stringify({ iso: now.toISOString(), utc: now.toUTCString(), unix: Math.floor(now.getTime() / 1000) })
    }
    case 'calculate': {
      const expr = String(args.expression ?? '').slice(0, 300)
      return JSON.stringify(safeCalc(expr))
    }
    case 'convert_currency': {
      const amount = Number(args.amount ?? 1)
      const from = String(args.from ?? '').toUpperCase().slice(0, 10)
      const to = String(args.to ?? '').toUpperCase().slice(0, 10)
      if (!from || !to) return JSON.stringify({ ok: false, error: 'missing from/to' })
      return JSON.stringify(await convertCurrency(amount, from, to))
    }
    case 'get_crypto_price': {
      const coin = String(args.coin ?? '').slice(0, 60)
      const currency = String(args.currency ?? 'usd').slice(0, 10)
      if (!coin) return JSON.stringify({ ok: false, error: 'missing coin' })
      return JSON.stringify(await getCryptoPrice(coin, currency))
    }
    case 'get_sports_scores': {
      const q = String(args.query ?? '').slice(0, 100)
      if (!q) return JSON.stringify({ ok: false, error: 'missing query' })
      return JSON.stringify(await getSportsScores(q))
    }
    case 'get_timezone': {
      const loc = String(args.location ?? '').slice(0, 100)
      if (!loc) return JSON.stringify({ ok: false, error: 'missing location' })
      return JSON.stringify(await getTimezone(loc))
    }
    case 'wikipedia_summary': {
      const q = String(args.query ?? '').slice(0, 150)
      if (!q) return JSON.stringify({ ok: false, error: 'missing query' })
      return JSON.stringify(await getWikipediaSummary(q))
    }
    case 'generate_image': {
      const prompt = String(args.prompt ?? '').slice(0, 1000)
      if (!prompt) return JSON.stringify({ ok: false, error: 'missing prompt' })
      const width  = Math.max(256, Math.min(2048, Number(args.width  ?? 1024)))
      const height = Math.max(256, Math.min(2048, Number(args.height ?? 1024)))
      const { generateImage } = await import('./imageGen')
      const result = await generateImage(prompt, { width, height })
      if (!result.ok) return JSON.stringify(result)
      // Return the markdown the model should embed verbatim in its reply.
      return JSON.stringify({
        ok: true,
        markdown: `![${prompt.slice(0, 60)}](${result.url})`,
        url: result.url,
        id: result.id,
      })
    }
    case 'code_execute': {
      const lang = String(args.language ?? '').slice(0, 30)
      const code = String(args.code ?? '').slice(0, 50_000)
      const stdin = String(args.stdin ?? '').slice(0, 10_000)
      if (!lang || !code) return JSON.stringify({ ok: false, error: 'missing language or code' })
      const { runPiston } = await import('./codeExec')
      return JSON.stringify(await runPiston(lang, code, stdin))
    }
    default:
      return JSON.stringify({ error: `unknown tool: ${name}` })
  }
}
