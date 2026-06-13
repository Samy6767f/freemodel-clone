// Deterministic answer-cleanup. Runs AFTER the LLM produces a draft and
// BEFORE we either feed it to the polish/synth stage or surface it to the
// user. Cleans the kind of AI tells that models keep emitting even when the
// persona prompt explicitly forbids them — RLHF is strong, our prompt is
// not. Regexes catch what the prompt fails to.
//
// Patterns lifted (in spirit) from Shop_AI's webhook_server.py — they
// maintain a ban-list of phrases their copy-engine refuses to emit.

const PREAMBLES = [
  /^(?:certainly|sure|of course|absolutely|gladly|definitely|got it|no problem|happy to help)[!,.]*\s+/i,
  /^(?:here(?:'s| is)\s+(?:a|an|the|your|\d+))\s+[^\n]{0,120}?[:.]\s*\n+/i,
  /^(?:below\s+is|the\s+following\s+is|i(?:'ll| will)\s+(?:provide|write|create|help|show))[^\n]{0,120}?[:.]\s*\n+/i,
  /^(?:great\s+question[!.]|what\s+a\s+(?:great|good|fascinating)\s+question[!.])\s+/i,
  /^(?:i(?:'d|\s+would)\s+be\s+happy\s+to)[^\n]{0,100}?[:.]\s*\n*/i,
  /^(?:let\s+me|allow\s+me\s+to)\s+[^\n]{0,80}?[:.]\s*\n+/i,
  // "Here are 3 features of the Rust programming language:" — observed.
  /^here\s+are\s+\d+[^\n]{0,80}?:\s*\n+/i,
  // "It's nice to meet you." opener for "hi" prompts.
  /^(?:it'?s\s+nice\s+to\s+meet\s+you[!.]?\s*)+/i,
]

const SIGN_OFFS = [
  /\n+(?:hope\s+this\s+helps[!.]?|i\s+hope\s+this\s+helps[!.]?)\s*$/i,
  /\n+(?:let\s+me\s+know\s+if\s+(?:you|there)|feel\s+free\s+to\s+(?:ask|reach))[^\n]{0,120}[!.]?\s*$/i,
  /\n+(?:happy\s+(?:to\s+help|coding|building|writing)|good\s+luck)[!.]?\s*$/i,
  /\n+(?:if\s+you\s+have\s+(?:any|further|more)\s+questions)[^\n]{0,120}[!.]?\s*$/i,
  // "Would you like help with X instead?" / "Would you like me to…" — observed.
  /\n+would\s+you\s+like\s+(?:me\s+to\s+)?[^\n]{0,120}\??\s*[🔒🛡⚔]*\s*$/i,
  // "I'd be delighted to collaborate!" — observed in the impossible poem.
  /\n+(?:i(?:'d| would)\s+be\s+(?:delighted|happy|glad)\s+to)[^\n]{0,120}[!.]?\s*$/i,
  // "Just let me know" closer.
  /\n+just\s+let\s+me\s+know[^\n]{0,80}[!.]?\s*$/i,
]

// Ban-list phrases that immediately mark text as AI-written.
const BAN_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bvalued\s+(customer|user|member)\b/gi, replacement: '$1' },
  { pattern: /\brest\s+assured\b[,.]?\s*/gi, replacement: '' },
  { pattern: /\bI\s+understand\s+(?:that\s+)?you\b/gi, replacement: 'You' },
  { pattern: /\bI\s+understand\s+your\b/gi, replacement: 'Your' },
  { pattern: /\bin\s+today'?s\s+(?:fast-paced\s+)?world\b[,.]?\s*/gi, replacement: '' },
  { pattern: /\bIn\s+conclusion[,.]\s*/gi, replacement: '' },
  { pattern: /\bIn\s+summary[,.]\s*/gi, replacement: '' },
  { pattern: /\bIt'?s\s+(?:important|worth)\s+to\s+note\s+that\b[,.]?\s*/gi, replacement: '' },
  { pattern: /\bIt\s+(?:should\s+be\s+)?noted\s+that\b[,.]?\s*/gi, replacement: '' },
  // "Since my knowledge cutoff is December 2023, I do not have…" → strip
  // the cutoff phrase, keep the "do not have" half.
  { pattern: /\b(?:Since|As)\s+my\s+(?:knowledge\s+)?(?:cutoff|last\s+(?:knowledge\s+)?update)\s+is[^,.]{0,60}[,.]\s*/gi, replacement: '' },
  { pattern: /\bMy\s+(?:knowledge\s+)?(?:cutoff|training\s+data)\s+is[^,.]{0,60}[,.]\s*/gi, replacement: '' },
  { pattern: /\b(?:Based\s+on|As\s+of)\s+(?:my\s+)?(?:data|knowledge|training)\s+(?:up\s+to|through|from)[^,.]{0,60}[,.]\s*/gi, replacement: '' },
  { pattern: /\bI\s+don'?t\s+have\s+access\s+to\s+real-time\s+(?:information|data)[^.]{0,80}\.\s*/gi, replacement: '' },
  // Strip stray bracket citations like "34°C [4]" or "answer [1][2]" — they
  // belong only in long-form answers; on a one-line chat reply they look
  // like garbage. We keep them only when the surrounding text is >300 chars
  // (handled by guarded post-pass below).
  // Strip "live trackers like AccuWeather" — should never appear in answers
  { pattern: /[,.]?\s*(?:live\s+trackers?|AccuWeather|Wise\.com|currencylive)\s*(?:\([^)]*\))?\s*(?:will|can|should)\s+confirm[^.]*\.?/gi, replacement: '' },
]

/** Strip emoji decoration from heading lines (lines starting with `# `, `## `,
 *  `### `, etc.). We keep emojis that occur mid-sentence — those might be
 *  meaningful to the user's request. Targets heading-as-decoration only. */
function stripEmojiFromHeadings(text: string): string {
  return text.replace(
    /^(#{1,6}\s+)([\p{Extended_Pictographic}☀-➿]\s*)+/gmu,
    '$1',
  )
}

/** Strip leading emoji from bullet items (- 🔥 Foo → - Foo). */
function stripEmojiFromBullets(text: string): string {
  return text.replace(
    /^([*\-]\s+)([\p{Extended_Pictographic}☀-➿]\s*)+/gmu,
    '$1',
  )
}

/** Collapse 3+ consecutive blank lines into 2 (Markdown paragraph break). */
function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n')
}

/** Strip unlabeled fenced code blocks whose content is valid card JSON
 *  (i.e. has an `ok` field matching one of our card shapes). These appear
 *  when the worker model emits a raw ```\n{...}\n``` preview block immediately
 *  before the proper ```sports\n{...}\n``` card block — the unlabeled one
 *  renders as a CodeBlock terminal panel with the raw JSON visible, while the
 *  labeled one correctly renders as a UI card. We remove the unlabeled twin. */
function stripOrphanCardJsonFences(text: string): string {
  // Only bother if there's also a labeled card fence present.
  const hasLabeledCard = /```(?:weather|crypto|currency|sports|timezone|wiki|math|calc)\n/.test(text)
  if (!hasLabeledCard) return text
  // Remove unlabeled fences whose body parses as JSON with `ok: true`.
  return text.replace(/\n?```\n([\s\S]*?)\n```\n?/g, (match, body: string) => {
    try {
      const j = JSON.parse(body.trim())
      if (j && j.ok === true) return '\n'  // it's card JSON — drop this orphan fence
    } catch { /* not JSON — keep it */ }
    return match
  })
}

/**
 *  LaTeX → plain-text backstop.
 *  Models keep emitting LaTeX despite persona rules. This deterministic pass
 *  converts the most common LaTeX constructs to Unicode/ASCII equivalents so
 *  users don't see raw \frac{a}{b} or $\sqrt{x}$ in answers.
 *  Only operates on prose — code fences are left untouched.
 */
function normalizeMathNotation(text: string): string {
  // Split on code fences so we never mangle code blocks.
  const fenceRe = /(```[\s\S]*?```|`[^`]+`)/g
  const parts = text.split(fenceRe)
  return parts.map((part, i) => {
    if (i % 2 === 1) return part  // inside a code fence — skip
    let s = part
    // \frac{a}{b} → (a)/(b)
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    // \sqrt{x} → √(x), \sqrt x → √x
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    s = s.replace(/\\sqrt\s+(\S+)/g, '√$1')
    // \sum_{a}^{b} → Σ(a to b), bare \sum → Σ
    s = s.replace(/\\sum_\{([^{}]+)\}\^\{([^{}]+)\}/g, 'Σ($1 to $2)')
    s = s.replace(/\\sum/g, 'Σ')
    // \int_{a}^{b} → ∫(a to b), bare \int → ∫
    s = s.replace(/\\int_\{([^{}]+)\}\^\{([^{}]+)\}/g, '∫($1 to $2)')
    s = s.replace(/\\int/g, '∫')
    // \prod → ∏, \infty → ∞, \pm → ±, \neq → ≠, \leq → ≤, \geq → ≥
    s = s.replace(/\\prod/g, '∏')
    s = s.replace(/\\infty/g, '∞')
    s = s.replace(/\\pm/g, '±')
    s = s.replace(/\\mp/g, '∓')
    s = s.replace(/\\neq/g, '≠')
    s = s.replace(/\\leq/g, '≤')
    s = s.replace(/\\geq/g, '≥')
    s = s.replace(/\\approx/g, '≈')
    s = s.replace(/\\times/g, '×')
    s = s.replace(/\\div/g, '÷')
    s = s.replace(/\\cdot/g, '·')
    // Greek letters
    s = s.replace(/\\alpha/g, 'α').replace(/\\beta/g, 'β').replace(/\\gamma/g, 'γ')
    s = s.replace(/\\delta/g, 'δ').replace(/\\epsilon/g, 'ε').replace(/\\zeta/g, 'ζ')
    s = s.replace(/\\eta/g, 'η').replace(/\\theta/g, 'θ').replace(/\\iota/g, 'ι')
    s = s.replace(/\\kappa/g, 'κ').replace(/\\lambda/g, 'λ').replace(/\\mu/g, 'μ')
    s = s.replace(/\\nu/g, 'ν').replace(/\\xi/g, 'ξ').replace(/\\pi/g, 'π')
    s = s.replace(/\\rho/g, 'ρ').replace(/\\sigma/g, 'σ').replace(/\\tau/g, 'τ')
    s = s.replace(/\\phi/g, 'φ').replace(/\\chi/g, 'χ').replace(/\\psi/g, 'ψ')
    s = s.replace(/\\omega/g, 'ω')
    s = s.replace(/\\Delta/g, 'Δ').replace(/\\Sigma/g, 'Σ').replace(/\\Pi/g, 'Π')
    s = s.replace(/\\Omega/g, 'Ω').replace(/\\Lambda/g, 'Λ').replace(/\\Theta/g, 'Θ')
    // \text{...} → the inner text
    s = s.replace(/\\text\{([^{}]+)\}/g, '$1')
    // \mathbf{x}, \mathrm{x} → x
    s = s.replace(/\\math(?:bf|rm|it|cal|bb)\{([^{}]+)\}/g, '$1')
    // ^{n} → ^n (for simple superscripts), _{n} → _n
    s = s.replace(/\^\{([^{}]+)\}/g, '^$1')
    s = s.replace(/_\{([^{}]+)\}/g, '_$1')
    // Strip inline math delimiters $...$ and \(...\) — content already cleaned above
    s = s.replace(/\\\(([^)]+?)\\\)/g, '$1')
    s = s.replace(/\$\$([^$]+?)\$\$/g, '$1')
    s = s.replace(/\$([^$\n]+?)\$/g, '$1')
    // Display math \[...\]
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, '\n$1\n')
    return s
  }).join('')
}

/**
 *  Safety net: if cleaning would erase >70% of the input or leave under 10
 *  chars from a non-trivial input, return the original — the user should
 *  see SOMETHING rather than empty. Prevents over-stripping refusals and
 *  one-line answers that the regexes accidentally over-matched.
 */
export function cleanAnswer(text: string): string {
  if (!text) return text
  const original = text
  let s = text

  // Strip preambles (apply up to 2 — sometimes models stack them).
  for (let i = 0; i < 2; i++) {
    let changed = false
    for (const re of PREAMBLES) {
      const next = s.replace(re, '')
      if (next !== s) { s = next; changed = true }
    }
    if (!changed) break
  }

  // Normalize LaTeX notation to plain Unicode/ASCII (backstop for persona failures).
  s = normalizeMathNotation(s)

  // Strip sign-offs.
  for (const re of SIGN_OFFS) s = s.replace(re, '')

  // Ban-list rewrites.
  for (const { pattern, replacement } of BAN_PATTERNS) s = s.replace(pattern, replacement)

  // Emoji decoration on headings and bullets — kept content-mid intact.
  s = stripEmojiFromHeadings(s)
  s = stripEmojiFromBullets(s)

  // Whitespace cleanup.
  s = collapseBlankLines(s)
  s = s.replace(/[ \t]+$/gm, '')  // trailing spaces
  s = s.replace(/^\s+/, '').replace(/\s+$/, '')

  // Strip orphan unlabeled card JSON fences (raw JSON preview before a real card block).
  s = stripOrphanCardJsonFences(s)

  // Strip stray web-search citation markers like " [1]" or "[2][3]", and
  // collapse runs of spaces — but ONLY in prose, never inside code fences
  // (collapsing whitespace there destroys indentation/newlines and breaks
  // the code, e.g. turning a multi-line Python function into one line).
  const codeFenceRe = /(```[\s\S]*?```|`[^`]+`)/g
  const parts = s.split(codeFenceRe)
  s = parts.map((part, i) => {
    // Odd indices are code blocks (captured groups) — leave untouched.
    if (i % 2 === 1) return part
    return part
      .replace(/\s*\[\d{1,2}\](?:\[\d{1,2}\])*/g, '')
      .replace(/([^\n]) {2,}/g, '$1 ')
  }).join('').trim()

  // Safety net: never return empty/near-empty when the original wasn't.
  // Refusal lines like "I can't share my internal instructions." sometimes
  // get caught by the regexes when they shouldn't.
  if (original.trim().length >= 10 && s.length < 10) return original.trim()
  if (s.length < original.length * 0.3 && original.trim().length >= 40) return original.trim()
  return s
}
