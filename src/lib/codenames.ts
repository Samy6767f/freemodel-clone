// Public-facing model identities.
//
// We never reveal raw provider/model ids in the UI — they leak our cost
// structure and let a competitor copy our recipe. Instead each model gets a
// mythic codename + an archetype tag (the role it plays in the council).
//
// Backend (logs, billing, admin overview) still uses the real provider/model
// id. Only the rendering layer rewrites to codenames.

export type Codename = {
  /** Display name shown in playground + landing. */
  name: string
  /** Short role label, e.g. "Speedster", "Reasoner". */
  archetype: string
  /** One-glyph badge that goes next to the name. */
  glyph: string
  /** Tailwind class for the accent dot/border. */
  tone: 'ember' | 'gold' | 'bronze' | 'ivory' | 'success' | 'info'
}

const FALLBACK: Codename = { name: 'Unknown Oracle', archetype: 'Specialist', glyph: '◯', tone: 'ivory' }

/** Lookup by "provider/model" string. Falls back to a generic Oracle name
 *  for any model we haven't catalogued yet. */
const TABLE: Record<string, Codename> = {
  // ── Groq ──────────────────────────────────────────────────────
  'groq/llama-3.1-8b-instant':            { name: 'Hermes',      archetype: 'Herald · routes & decides', glyph: '⚡', tone: 'gold' },
  'groq/llama-3.3-70b-versatile':         { name: 'Achilles',    archetype: 'Speedster · the Voice',     glyph: '⚔', tone: 'ember' },
  'groq/qwen/qwen3-32b':                  { name: 'Daedalus',    archetype: 'Craftsman · short code',    glyph: '⌬', tone: 'bronze' },
  'groq/openai/gpt-oss-120b':             { name: 'Argus',       archetype: 'Many-eyed observer',        glyph: '◉', tone: 'ivory' },

  // ── NVIDIA NIM ────────────────────────────────────────────────
  'nim/deepseek-ai/deepseek-v4-pro':      { name: 'Oracle',      archetype: 'Deep reasoner · 1.6T MoE',  glyph: '☉', tone: 'ember' },
  'nim/deepseek-ai/deepseek-v4-flash':    { name: 'Hephaestus',  archetype: 'Forge · fast coding',       glyph: '⌖', tone: 'bronze' },
  'nim/qwen/qwen3-coder-480b-a35b-instruct': { name: 'Vulcan',   archetype: 'Master smith · agentic',    glyph: '⚒', tone: 'bronze' },
  'nim/qwen/qwen3.5-397b-a17b':           { name: 'Solon',       archetype: 'Sage · long-form',          glyph: '✦', tone: 'gold' },
  'nim/qwen/qwen3.5-122b-a10b':           { name: 'Diogenes',    archetype: 'Pragmatic translator',      glyph: '⇆', tone: 'bronze' },
  'nim/minimaxai/minimax-m2.7':           { name: 'Pythia',      archetype: 'Mystic · creative & RL',    glyph: '✺', tone: 'gold' },
  'nim/nvidia/llama-3.3-nemotron-super-49b-v1': { name: 'Pallas', archetype: 'Strategist · RLHF',        glyph: '◈', tone: 'info' },
  'nim/nvidia/llama-3.1-nemotron-ultra-253b-v1': { name: 'Olympus', archetype: 'Apex strategist',        glyph: '✷', tone: 'gold' },
  'nim/nvidia/nemotron-3-super-120b-a12b': { name: 'Pallas Major', archetype: 'Strategist · 120B MoE',   glyph: '◈', tone: 'info' },
  'nim/nvidia/nemotron-3-ultra-550b-a55b': { name: 'Olympus Ultra', archetype: 'Apex · 550B reasoning',  glyph: '✷', tone: 'gold' },
  'nim/mistralai/mistral-nemotron':       { name: 'Helios',      archetype: 'Tool-caller',               glyph: '⌘', tone: 'info' },
  'nim/mistralai/mistral-large-3-675b-instruct-2512': { name: 'Hera', archetype: 'EU sovereign · 675B',  glyph: '✺', tone: 'gold' },
  'nim/nvidia/nemotron-nano-12b-v2-vl':   { name: 'Iris',        archetype: 'Eyes · vision',             glyph: '◉', tone: 'gold' },
  'nim/meta/llama-4-maverick-17b-128e-instruct': { name: 'Perseus', archetype: 'Bold researcher · vision', glyph: '♆', tone: 'info' },
  'nim/meta/llama-3.3-70b-instruct':      { name: 'Atlas',       archetype: 'Versatile generalist',      glyph: '◐', tone: 'bronze' },
  'nim/moonshotai/kimi-k2.6':             { name: 'Selene',      archetype: 'Lunar · long-horizon agent',glyph: '☾', tone: 'gold' },
  'nim/z-ai/glm-5.1':                     { name: 'Lao Zi',      archetype: 'Translator · Chinese-EN',   glyph: '⇆', tone: 'bronze' },

  // ── OpenRouter :free ──────────────────────────────────────────
  'openrouter/qwen/qwen3-coder:free':     { name: 'Talos',       archetype: 'Bronze automaton · code',   glyph: '⌬', tone: 'bronze' },
  'openrouter/moonshotai/kimi-k2.6:free': { name: 'Selene',      archetype: 'Lunar · agentic creative',  glyph: '☾', tone: 'gold' },
  'openrouter/qwen/qwen3-next-80b-a3b-instruct:free': { name: 'Jason', archetype: 'Voyager · long ctx',  glyph: '⟆', tone: 'info' },
  'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free': { name: 'Olympus Ultra', archetype: 'Apex · 550B', glyph: '✷', tone: 'gold' },
  'openrouter/nvidia/nemotron-3-super-120b-a12b:free': { name: 'Pallas Major', archetype: '120B strategist', glyph: '◈', tone: 'info' },
  'openrouter/nvidia/nemotron-nano-12b-v2-vl:free': { name: 'Iris Minor', archetype: 'Eyes · vision',     glyph: '◉', tone: 'gold' },
  'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': { name: 'Cassandra', archetype: 'Omni · multimodal reasoner', glyph: '◉', tone: 'gold' },
  'openrouter/meta-llama/llama-3.3-70b-instruct:free': { name: 'Atlas Free', archetype: 'Open generalist', glyph: '◐', tone: 'bronze' },
  'openrouter/openai/gpt-oss-120b:free':  { name: 'Prometheus',  archetype: 'Open OpenAI lineage',       glyph: '☀', tone: 'ember' },
  'openrouter/google/gemma-4-31b-it:free': { name: 'Argus',      archetype: 'Vision · tool-use',         glyph: '◉', tone: 'gold' },
  'openrouter/google/gemma-4-26b-a4b-it:free': { name: 'Argus Minor', archetype: 'Compact vision',       glyph: '◉', tone: 'ivory' },
  'openrouter/nousresearch/hermes-3-llama-3.1-405b:free': { name: 'Hermes Maxima', archetype: 'Tool-binder · 405B', glyph: '⌘', tone: 'info' },
  'openrouter/z-ai/glm-4.5-air:free':     { name: 'Lao Zi Air',  archetype: 'Chinese · hybrid thinking', glyph: '⇆', tone: 'bronze' },

  // ── Google Gemini ─────────────────────────────────────────────
  'gemini/gemini-2.5-flash':              { name: 'Themis',      archetype: 'Judge · arbiter',           glyph: '⚖', tone: 'gold' },
  'gemini/gemini-2.5-flash-lite':         { name: 'Iris Swift',  archetype: 'Swift messenger',           glyph: '✦', tone: 'gold' },
  'gemini/gemini-2.5-pro':                { name: 'Apollo',      archetype: 'Far-seeing · 1M ctx',       glyph: '☀', tone: 'gold' },

  // ── Mistral ───────────────────────────────────────────────────
  'mistral/codestral-latest':             { name: 'Anvil',       archetype: 'Code smith',                glyph: '⌖', tone: 'bronze' },
  'mistral/mistral-large-latest':         { name: 'Demeter',     archetype: 'European creative',         glyph: '✺', tone: 'gold' },
  'mistral/mistral-medium-3.5':           { name: 'Argus Minor', archetype: 'Vision · OCR',              glyph: '◉', tone: 'ivory' },
  'mistral/magistral-medium-latest':      { name: 'Phaedra',     archetype: 'Reasoning · Mistral RL',    glyph: '☉', tone: 'ember' },

  // ── SambaNova ─────────────────────────────────────────────────
  'sambanova/Meta-Llama-3.3-70B-Instruct': { name: 'Zeus',        archetype: 'Sovereign · fast 70B',     glyph: '⚡', tone: 'ember' },
  'sambanova/DeepSeek-V3.2':               { name: 'Oracle Maxima', archetype: 'Deep reasoner · scale',  glyph: '☉', tone: 'ember' },
  'sambanova/Llama-4-Maverick-17B-128E-Instruct': { name: 'Perseus Major', archetype: 'Bold · 128 experts', glyph: '♆', tone: 'info' },
  'sambanova/MiniMax-M2.7':                { name: 'Pythia Major', archetype: 'Mystic · max scale',      glyph: '✺', tone: 'gold' },

  // ── AI21 ──────────────────────────────────────────────────────
  'ai21/jamba-large-1.7-2025-07':         { name: 'Mnemosyne',   archetype: 'Memory · Mamba hybrid',     glyph: '⟆', tone: 'ivory' },
  'ai21/jamba-large':                     { name: 'Mnemosyne',   archetype: 'Memory · Mamba hybrid',     glyph: '⟆', tone: 'ivory' },

  // ── HuggingFace fallback ──────────────────────────────────────
  'hf/cheapest':                          { name: 'Wandering Mendicant', archetype: 'Fallback router',   glyph: '◯', tone: 'ivory' },

  // ── Cohere Rerank (appears as judge identifier) ───────────────
  'cohere/rerank-v3.5':                   { name: 'The Tribunal', archetype: 'Three-judge rerank',       glyph: '⚖', tone: 'gold' },
}

/** Resolve a "provider/model" string (as emitted by lib/providers.ts) to a
 *  codename. Unknown ids get a deterministic Oracle/Forge/Spartan name based
 *  on a tiny hash so a model we forgot to catalogue still looks intentional. */
export function codenameFor(id: string): Codename {
  if (TABLE[id]) return TABLE[id]
  // Strip trailing ":free" or version suffix and try again.
  const stripped = id.replace(/:free$/, '').replace(/-\d{8}$/, '')
  if (TABLE[stripped]) return TABLE[stripped]
  // Deterministic synthetic name so repeat invocations look consistent.
  return synthetic(id)
}

const SYNTHETIC_NAMES = [
  'Patroclus', 'Ajax', 'Diomedes', 'Telemachus', 'Nestor',
  'Chiron', 'Orion', 'Calypso', 'Circe', 'Andromeda',
  'Heracles', 'Theseus', 'Bellerophon', 'Phaedra', 'Triton',
]
const SYNTHETIC_ROLES = ['Specialist', 'Adept', 'Counselor', 'Lieutenant', 'Champion']

function synthetic(id: string): Codename {
  let h = 0
  for (let i = 0; i < id.length; i++) h = ((h << 5) - h + id.charCodeAt(i)) | 0
  const n = Math.abs(h)
  return {
    name: SYNTHETIC_NAMES[n % SYNTHETIC_NAMES.length],
    archetype: SYNTHETIC_ROLES[n % SYNTHETIC_ROLES.length],
    glyph: ['✦','◈','◉','✷','✺','⚔','⌬','♆','☉','☀'][n % 10],
    tone: (['ember','gold','bronze','ivory','info'] as const)[n % 5],
  }
}

/** Maps a tone keyword to Tailwind colour utilities so call sites stay short. */
export function toneClasses(tone: Codename['tone']): { text: string; dot: string; border: string; bg: string } {
  switch (tone) {
    case 'ember':   return { text: 'text-accent', dot: 'bg-accent', border: 'border-accent/40', bg: 'bg-accent/5' }
    case 'gold':    return { text: 'text-gold',   dot: 'bg-gold',   border: 'border-gold/40',   bg: 'bg-gold/5' }
    case 'bronze':  return { text: 'text-bronze', dot: 'bg-bronze', border: 'border-bronze/40', bg: 'bg-bronze/5' }
    case 'success': return { text: 'text-success',dot: 'bg-success',border: 'border-success/40',bg: 'bg-success/5' }
    case 'info':    return { text: 'text-info',   dot: 'bg-info',   border: 'border-info/40',   bg: 'bg-info/5' }
    case 'ivory':   return { text: 'text-ivory',  dot: 'bg-ivory/60', border: 'border-ivory/20', bg: 'bg-ivory/5' }
  }
}
