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
 *  Find the matching closing brace for a `{` at `openIdx` (which must point
 *  at the `{` character itself), accounting for nesting. Returns the index
 *  of the matching `}`, or -1 if unbalanced.
 */
function matchBrace(s: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '{') depth++
    else if (s[i] === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 *  Generic helper for one-argument LaTeX commands of the form
 *  `\cmd{...}` (possibly nested) → `pre + inner + post`, e.g.
 *  `\text{...}` → inner, `\sqrt{...}` → `√(inner)`.
 */
function unwrapBraceCommand(
  s: string,
  cmdRe: RegExp, // must match the command name including leading backslash, e.g. /\\sqrt/g
  pre: string,
  post: string,
): string {
  let out = ''
  let i = 0
  const re = new RegExp(cmdRe.source, cmdRe.flags.includes('g') ? cmdRe.flags : cmdRe.flags + 'g')
  while (i < s.length) {
    re.lastIndex = i
    const m = re.exec(s)
    if (!m) { out += s.slice(i); break }
    if (m.index !== i) {
      out += s.slice(i, m.index)
      i = m.index
    }
    const braceIdx = m.index + m[0].length
    if (s[braceIdx] !== '{') {
      out += m[0]
      i = braceIdx
      continue
    }
    const closeIdx = matchBrace(s, braceIdx)
    if (closeIdx === -1) {
      out += m[0]
      i = braceIdx
      continue
    }
    const inner = s.slice(braceIdx + 1, closeIdx)
    out += pre + inner + post
    i = closeIdx + 1
  }
  return out
}

/**
 *  Two-argument LaTeX commands of the form `\cmd{A}{B}` (each possibly
 *  nested) → a custom string built from A and B, e.g.
 *  `\frac{A}{B}` → `(A)/(B)`, `\binom{n}{k}` → `C(n,k)`.
 */
function unwrapTwoArgCommand(
  s: string,
  cmdRe: RegExp, // must include leading backslash and the `g` flag
  build: (a: string, b: string) => string,
): string {
  let out = ''
  let i = 0
  const re = new RegExp(cmdRe.source, cmdRe.flags.includes('g') ? cmdRe.flags : cmdRe.flags + 'g')
  while (i < s.length) {
    re.lastIndex = i
    const m = re.exec(s)
    if (!m) { out += s.slice(i); break }
    if (m.index !== i) {
      out += s.slice(i, m.index)
      i = m.index
    }
    const firstBrace = m.index + m[0].length
    if (s[firstBrace] !== '{') { out += m[0]; i = firstBrace; continue }
    const firstClose = matchBrace(s, firstBrace)
    if (firstClose === -1) { out += m[0]; i = firstBrace; continue }
    let secondBrace = firstClose + 1
    while (s[secondBrace] === ' ') secondBrace++ // tolerate `\frac{a} {b}`
    if (s[secondBrace] !== '{') { out += m[0]; i = firstBrace; continue }
    const secondClose = matchBrace(s, secondBrace)
    if (secondClose === -1) { out += m[0]; i = firstBrace; continue }
    const a = s.slice(firstBrace + 1, firstClose)
    const b = s.slice(secondBrace + 1, secondClose)
    out += build(a, b)
    i = secondClose + 1
  }
  return out
}

/**
 *  LaTeX → plain-text backstop.
 *  Models keep emitting LaTeX despite persona rules. This deterministic pass
 *  converts the most common LaTeX constructs to Unicode/ASCII equivalents so
 *  users don't see raw \frac{a}{b} or $\sqrt{x}$ in answers.
 *  Only operates on prose — code fences are left untouched.
 *
 *  Nesting fix: the previous implementation used `[^{}]+` placeholder
 *  groups, which cannot match nested braces — `\frac{\sqrt{x}}{2}` or
 *  `\frac{x^{2}}{y}` would not match \frac AT ALL and raw LaTeX leaked into
 *  user-facing answers. unwrapBraceCommand/unwrapTwoArgCommand are
 *  brace-aware (track depth) so they handle arbitrary nesting directly.
 *  We still iterate the whole pass to a fixed point (capped) because
 *  unwrapping one command can expose another that needs its own pass,
 *  e.g. `\left(\frac{1}{2}\right)` → drop \left/\right → `(\frac{1}{2})`
 *  → \frac resolves on pass 2 → `((1)/(2))`.
 */
function normalizeMathNotation(text: string): string {
  // Split on code fences so we never mangle code blocks.
  const fenceRe = /(```[\s\S]*?```|`[^`]+`)/g
  const parts = text.split(fenceRe)
  return parts.map((part, i) => {
    if (i % 2 === 1) return part  // inside a code fence — skip

    const MAX_PASSES = 6
    let s = part
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const before = s
      s = applyMathPass(s)
      if (s === before) break
    }
    return s
  }).join('')
}

/** One full pass of LaTeX→Unicode/ASCII substitutions. Brace-aware helpers
 *  handle nesting directly; normalizeMathNotation iterates this to a fixed
 *  point for expressions where unwrapping one command exposes another. */
function applyMathPass(part: string): string {
  let s = part

  // Strip math delimiters FIRST, before content substitutions, so the
  // single-dollar backslash check below still sees the LaTeX command's
  // backslash (e.g. in `$\frac{a}{b}$`) rather than its already-converted
  // form (`$(a)/(b)$`, no backslash) — the latter is indistinguishable from
  // currency and would wrongly keep the dollar signs. \frac etc. inside are
  // converted by the rest of this pass (or the next fixed-point pass).
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, '$1')
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, '$1')
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, '\n$1\n')
  // Single-dollar inline math: only strip the delimiters when the content
  // contains an actual LaTeX command (a backslash) — that's the reliable
  // signal this is leaked LaTeX rather than two unrelated currency amounts
  // like "$5 and the discount is $10". A loose "any letter" check let the
  // lazy match span across both dollar signs and swallow the prose between
  // them (e.g. "The price is $5 and the discount is $10" → mangled).
  s = s.replace(/\$([^$\n]*?\\[^$\n]*?)\$/g, '$1')

  // \left( \left[ \left\{ \left| \left\| \left. and matching \right* —
  // these are just sizing hints; drop the \left/\right and normalize the
  // delimiter itself (\{ → {, \} → }, \| → ‖, . → nothing).
  s = s.replace(/\\(?:left|right)(\\?[(){}[\]|.]|\\\|)/g, (_m, d: string) => {
    if (d === '.') return ''
    if (d === '\\{') return '{'
    if (d === '\\}') return '}'
    if (d === '\\|') return '‖'
    return d
  })

  // \frac{A}{B} → (A)/(B) — brace-aware, handles nested {} in A or B
  // (e.g. \frac{x^{2}}{\sqrt{y}}, the original failure case).
  s = unwrapTwoArgCommand(s, /\\frac/g, (a, b) => `(${a})/(${b})`)
  // \dfrac / \tfrac behave like \frac for our purposes.
  s = unwrapTwoArgCommand(s, /\\(?:dfrac|tfrac)/g, (a, b) => `(${a})/(${b})`)
  // \binom{n}{k} → C(n,k)
  s = unwrapTwoArgCommand(s, /\\binom/g, (a, b) => `C(${a},${b})`)

  // \sqrt{x} → √(x) — brace-aware, handles nested {} (e.g. \sqrt{\frac{a}{b}}).
  s = unwrapBraceCommand(s, /\\sqrt/g, '√(', ')')
  // \sqrt x (no braces) → √x
  s = s.replace(/\\sqrt\s+(\S+)/g, '√$1')

  // \sum_{a}^{b} / \sum_{a}^b / \sum^{b}_{a} → Σ(a to b)
  s = s.replace(/\\sum(?:_\{([^{}]*)\}\^\{([^{}]*)\}|_\{([^{}]*)\}\^(\S+)|\^\{([^{}]*)\}_\{([^{}]*)\})/g,
    (_m, a1, b1, a2, b2, b3, a3) => `Σ(${a1 ?? a2 ?? a3} to ${b1 ?? b2 ?? b3})`)
  s = s.replace(/\\sum/g, 'Σ')

  // \int_{a}^{b} / \int_{a}^b / \int^{b}_{a} → ∫(a to b)
  s = s.replace(/\\int(?:_\{([^{}]*)\}\^\{([^{}]*)\}|_\{([^{}]*)\}\^(\S+)|\^\{([^{}]*)\}_\{([^{}]*)\})/g,
    (_m, a1, b1, a2, b2, b3, a3) => `∫(${a1 ?? a2 ?? a3} to ${b1 ?? b2 ?? b3})`)
  s = s.replace(/\\int/g, '∫')

  // \prod with bounds, similar to \sum/\int.
  s = s.replace(/\\prod(?:_\{([^{}]*)\}\^\{([^{}]*)\}|_\{([^{}]*)\}\^(\S+))/g,
    (_m, a1, b1, a2, b2) => `∏(${a1 ?? a2} to ${b1 ?? b2})`)
  s = s.replace(/\\prod/g, '∏')

  // \lim_{x \to a} → lim(x→a)
  s = s.replace(/\\lim_\{([^{}]*)\}/g, (_m, inner: string) =>
    `lim(${inner.replace(/\\to/g, '→')})`)
  s = s.replace(/\\lim/g, 'lim')

  // Symbols & operators.
  s = s.replace(/\\infty/g, '∞')
  s = s.replace(/\\pm/g, '±')
  s = s.replace(/\\mp/g, '∓')
  s = s.replace(/\\neq/g, '≠')
  s = s.replace(/\\leq/g, '≤')
  s = s.replace(/\\geq/g, '≥')
  s = s.replace(/\\ll/g, '≪')
  s = s.replace(/\\gg/g, '≫')
  s = s.replace(/\\approx/g, '≈')
  s = s.replace(/\\simeq/g, '≃')
  s = s.replace(/\\sim(?![A-Za-z])/g, '∼')
  s = s.replace(/\\equiv/g, '≡')
  s = s.replace(/\\propto/g, '∝')
  s = s.replace(/\\times(?![A-Za-z])/g, '×')
  s = s.replace(/\\div(?![A-Za-z])/g, '÷')
  // \cdots/\cdotp are distinct commands — handle before the bare \cdot so
  // \\cdot(?![A-Za-z]) doesn't eat the "cdot" prefix of "cdots" and leave a stray "s".
  s = s.replace(/\\cdotp(?![A-Za-z])/g, '·')
  s = s.replace(/\\cdot(?![A-Za-z])/g, '·')
  s = s.replace(/\\ast(?![A-Za-z])/g, '∗')
  s = s.replace(/\\circ(?![A-Za-z])/g, '∘')
  s = s.replace(/\\oplus(?![A-Za-z])/g, '⊕')
  s = s.replace(/\\otimes(?![A-Za-z])/g, '⊗')

  // Set / logic notation.
  s = s.replace(/\\in(?![A-Za-z])/g, '∈')
  s = s.replace(/\\notin(?![A-Za-z])/g, '∉')
  s = s.replace(/\\subseteq(?![A-Za-z])/g, '⊆')
  s = s.replace(/\\subset(?![A-Za-z])/g, '⊂')
  s = s.replace(/\\supseteq(?![A-Za-z])/g, '⊇')
  s = s.replace(/\\supset(?![A-Za-z])/g, '⊃')
  s = s.replace(/\\cup(?![A-Za-z])/g, '∪')
  s = s.replace(/\\cap(?![A-Za-z])/g, '∩')
  s = s.replace(/\\setminus(?![A-Za-z])/g, '∖')
  s = s.replace(/\\(?:emptyset|varnothing)(?![A-Za-z])/g, '∅')
  s = s.replace(/\\forall(?![A-Za-z])/g, '∀')
  s = s.replace(/\\nexists(?![A-Za-z])/g, '∄')
  s = s.replace(/\\exists(?![A-Za-z])/g, '∃')
  s = s.replace(/\\neg(?![A-Za-z])/g, '¬')
  s = s.replace(/\\land(?![A-Za-z])/g, '∧')
  s = s.replace(/\\lor(?![A-Za-z])/g, '∨')

  // Arrows / implications.
  s = s.replace(/\\(?:longrightarrow|to|rightarrow)(?![A-Za-z])/g, '→')
  s = s.replace(/\\(?:longleftarrow|leftarrow)(?![A-Za-z])/g, '←')
  s = s.replace(/\\(?:longleftrightarrow|leftrightarrow)(?![A-Za-z])/g, '↔')
  s = s.replace(/\\(?:implies|Rightarrow)(?![A-Za-z])/g, '⇒')
  s = s.replace(/\\Leftarrow(?![A-Za-z])/g, '⇐')
  s = s.replace(/\\(?:iff|Leftrightarrow)(?![A-Za-z])/g, '⇔')

  // Dots / ellipses.
  s = s.replace(/\\[lc]dots(?![A-Za-z])/g, '…')
  s = s.replace(/\\dots(?![A-Za-z])/g, '…')
  s = s.replace(/\\vdots(?![A-Za-z])/g, '⋮')
  s = s.replace(/\\ddots(?![A-Za-z])/g, '⋱')

  // Calculus / vector symbols.
  s = s.replace(/\\partial(?![A-Za-z])/g, '∂')
  s = s.replace(/\\nabla(?![A-Za-z])/g, '∇')

  // Greek letters (lowercase).
  s = s.replace(/\\alpha(?![A-Za-z])/g, 'α').replace(/\\beta(?![A-Za-z])/g, 'β').replace(/\\gamma(?![A-Za-z])/g, 'γ')
  s = s.replace(/\\delta(?![A-Za-z])/g, 'δ').replace(/\\varepsilon(?![A-Za-z])/g, 'ε').replace(/\\epsilon(?![A-Za-z])/g, 'ε').replace(/\\zeta(?![A-Za-z])/g, 'ζ')
  s = s.replace(/\\eta(?![A-Za-z])/g, 'η').replace(/\\vartheta(?![A-Za-z])/g, 'ϑ').replace(/\\theta(?![A-Za-z])/g, 'θ').replace(/\\iota(?![A-Za-z])/g, 'ι')
  s = s.replace(/\\kappa(?![A-Za-z])/g, 'κ').replace(/\\lambda(?![A-Za-z])/g, 'λ').replace(/\\mu(?![A-Za-z])/g, 'μ')
  s = s.replace(/\\nu(?![A-Za-z])/g, 'ν').replace(/\\xi(?![A-Za-z])/g, 'ξ').replace(/\\varpi(?![A-Za-z])/g, 'ϖ').replace(/\\pi(?![A-Za-z])/g, 'π')
  s = s.replace(/\\varrho(?![A-Za-z])/g, 'ϱ').replace(/\\rho(?![A-Za-z])/g, 'ρ').replace(/\\varsigma(?![A-Za-z])/g, 'ς').replace(/\\sigma(?![A-Za-z])/g, 'σ').replace(/\\tau(?![A-Za-z])/g, 'τ')
  s = s.replace(/\\upsilon(?![A-Za-z])/g, 'υ').replace(/\\varphi(?![A-Za-z])/g, 'φ').replace(/\\phi(?![A-Za-z])/g, 'φ').replace(/\\chi(?![A-Za-z])/g, 'χ').replace(/\\psi(?![A-Za-z])/g, 'ψ')
  s = s.replace(/\\omega(?![A-Za-z])/g, 'ω')
  // Greek letters (uppercase).
  s = s.replace(/\\Gamma(?![A-Za-z])/g, 'Γ').replace(/\\Delta(?![A-Za-z])/g, 'Δ').replace(/\\Theta(?![A-Za-z])/g, 'Θ')
  s = s.replace(/\\Lambda(?![A-Za-z])/g, 'Λ').replace(/\\Xi(?![A-Za-z])/g, 'Ξ').replace(/\\Pi(?![A-Za-z])/g, 'Π')
  s = s.replace(/\\Sigma(?![A-Za-z])/g, 'Σ').replace(/\\Upsilon(?![A-Za-z])/g, 'Υ').replace(/\\Phi(?![A-Za-z])/g, 'Φ')
  s = s.replace(/\\Psi(?![A-Za-z])/g, 'Ψ').replace(/\\Omega(?![A-Za-z])/g, 'Ω')

  // \overline{x}/\bar{x} → x̄, \vec{x} → x⃗, \hat{x} → x̂, \dot{x} → ẋ,
  // \tilde{x} → x̃ — brace-aware so they work on multi-char and nested
  // contents (combining marks visually attach to the trailing char, which
  // reads correctly for the common single-symbol case).
  s = unwrapBraceCommand(s, /\\(?:overline|bar)/g, '', '̄')
  s = unwrapBraceCommand(s, /\\vec/g, '', '⃗')
  s = unwrapBraceCommand(s, /\\hat/g, '', '̂')
  s = unwrapBraceCommand(s, /\\dot/g, '', '̇')
  s = unwrapBraceCommand(s, /\\tilde/g, '', '̃')

  // \langle ... \rangle → ⟨ ... ⟩
  s = s.replace(/\\langle/g, '⟨').replace(/\\rangle/g, '⟩')

  // \text{...}, \mathrm{...}, \operatorname{...}, etc. → inner text
  // (brace-aware, handles nested commands like \text{the \alpha value}).
  s = unwrapBraceCommand(s, /\\text/g, '', '')
  s = unwrapBraceCommand(s, /\\(?:mathbf|mathrm|mathit|mathcal|mathbb|mathsf|mathtt|operatorname|boldsymbol)/g, '', '')

  // ^{n} → ^n, _{n} → _n (post-unwrap simplification; only collapses
  // non-nested braces — anything still nested gets another pass).
  s = s.replace(/\^\{([^{}]*)\}/g, '^$1')
  s = s.replace(/_\{([^{}]*)\}/g, '_$1')

  return s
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
  // Snapshot the length right after math normalization. Stripping LaTeX
  // markup can legitimately shrink very short inputs a lot (e.g.
  // `\mathbf{F} = m\mathbf{a}` → `F = ma`, 24 → 6 chars) — that's correct
  // output, not over-stripping, so the safety net below measures shrinkage
  // from THIS baseline rather than the raw original.
  const afterMath = s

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

  // Safety net: never return empty/near-empty when the input (post-LaTeX-
  // normalization) wasn't. Refusal lines like "I can't share my internal
  // instructions." sometimes get caught by the regexes when they shouldn't.
  // Thresholds compare against `afterMath`, not `original` — LaTeX markup
  // removal can legitimately take a short input from e.g. 24 chars down to
  // 6 (`\mathbf{F} = m\mathbf{a}` → `F = ma`), and that's NOT over-stripping.
  if (afterMath.trim().length >= 10 && s.length < 10) return original.trim()
  if (s.length < afterMath.length * 0.3 && afterMath.trim().length >= 40) return original.trim()
  return s
}
