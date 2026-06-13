// Code execution sandbox — multi-backend with automatic fallback.
//
// Backend priority (set via env vars):
//   1. PISTON_URL         — self-hosted Piston instance (recommended for prod)
//   2. JUDGE0_URL         — self-hosted or RapidAPI Judge0 CE instance
//   3. JUDGE0_RAPIDAPI_KEY — Judge0 via RapidAPI free tier (2000 req/day)
//   Glot.io is used as final fallback for common languages.
//
// Public Piston (emkc.org) was discontinued Feb 2026. Host your own:
//   docker run -d --name piston -p 2000:2000 ghcr.io/engineer-man/piston
//   Then set PISTON_URL=http://your-host:2000/api/v2/piston
//
// Judge0 CE (free public): https://judge0.com — set JUDGE0_URL=https://ce.judge0.com
//   or use RapidAPI free tier: https://rapidapi.com/judge0-official/api/judge0-ce
//
// Two entry points:
//   - `runPiston(lang, code)`           — low-level execute
//   - `withCodeExecution(stream, ...)`  — wraps a council stream and appends
//     a real **Output:** block when the user asked to "run"/"execute" code
//     and the final answer contains a runnable fenced code block.

// ── Backend detection ─────────────────────────────────────────────────────────

const PISTON_BASE    = process.env.PISTON_URL?.replace(/\/$/, '')
const JUDGE0_BASE    = (process.env.JUDGE0_URL ?? 'https://ce.judge0.com').replace(/\/$/, '')
const JUDGE0_API_KEY = process.env.JUDGE0_RAPIDAPI_KEY  // optional, for RapidAPI

type Runtime = { language: string; version: string; aliases?: string[] }
let runtimesCache: Runtime[] | null = null
let runtimesCachedAt = 0

// Judge0 language ID map (CE edition)
const JUDGE0_LANG_IDS: Record<string, number> = {
  python:     71,  // Python 3.8
  javascript: 63,  // Node.js 12
  typescript: 74,  // TypeScript 3.7
  cpp:        54,  // C++ (GCC 9.2)
  c:          50,  // C (GCC 9.2)
  java:       62,  // Java 13
  go:         60,  // Go 1.13
  rust:       73,  // Rust 1.40
  ruby:       72,  // Ruby 2.7
  php:        68,  // PHP 7.4
  csharp:     51,  // C# Mono 6.6
  kotlin:     78,  // Kotlin 1.3
  swift:      83,  // Swift 5.2
  lua:        64,  // Lua 5.3
  perl:       85,  // Perl 5.28
  r:          80,  // R 4.0
}

async function getRuntimes(): Promise<Runtime[]> {
  const now = Date.now()
  if (runtimesCache && now - runtimesCachedAt < 60 * 60 * 1000) return runtimesCache
  if (!PISTON_BASE) {
    // No Piston — synthesise runtime list from Judge0 lang map so callers still work
    runtimesCache = Object.keys(JUDGE0_LANG_IDS).map(lang => ({ language: lang, version: '*', aliases: [] }))
    runtimesCachedAt = now
    return runtimesCache
  }
  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), 8000)
  try {
    const r = await fetch(`${PISTON_BASE}/runtimes`, { signal: ctrl.signal })
    if (!r.ok) throw new Error(`runtimes HTTP ${r.status}`)
    runtimesCache = await r.json()
    runtimesCachedAt = now
    return runtimesCache ?? []
  } finally {
    clearTimeout(tid)
  }
}

// ── Judge0 execution ──────────────────────────────────────────────────────────

async function runJudge0(langId: number, code: string, stdin = ''): Promise<ExecResult & { ok: true } | { ok: false; error: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  let base = JUDGE0_BASE
  if (JUDGE0_API_KEY) {
    headers['X-RapidAPI-Key']  = JUDGE0_API_KEY
    headers['X-RapidAPI-Host'] = 'judge0-ce.p.rapidapi.com'
    base = 'https://judge0-ce.p.rapidapi.com'
  }

  // Submit
  const submit = await fetch(`${base}/submissions?base64_encoded=false&wait=true`, {
    method:  'POST',
    headers,
    body:    JSON.stringify({ language_id: langId, source_code: code, stdin }),
    signal:  AbortSignal.timeout(20000),
  })
  if (!submit.ok) {
    const t = await submit.text().catch(() => '')
    return { ok: false, error: `Judge0 submit failed: HTTP ${submit.status} ${t.slice(0, 100)}` }
  }
  const j = await submit.json() as any

  const statusId = j?.status?.id ?? 0
  // 1=queued 2=processing 3=accepted 4=wrong answer 5=TLE 6=compile error 7-12=runtime errors 13=internal error
  if (statusId === 6) {
    return { ok: true, stdout: '', stderr: j.compile_output ?? 'Compile error', exitCode: 1, language: String(langId) }
  }
  if (statusId === 5) {
    return { ok: false, error: 'Time limit exceeded (5s)' }
  }
  if (statusId >= 7 && statusId <= 12) {
    return { ok: true, stdout: j.stdout ?? '', stderr: j.stderr ?? `Runtime error (status ${statusId})`, exitCode: j.exit_code ?? 1, language: String(langId) }
  }

  return {
    ok:       true,
    stdout:   (j.stdout ?? '').trim(),
    stderr:   (j.stderr ?? j.compile_output ?? '').trim(),
    exitCode: j.exit_code ?? 0,
    language: String(langId),
  }
}

/** Map common fenced-code-block language tags to Piston language names. */
const LANG_ALIASES: Record<string, string> = {
  py: 'python', python3: 'python', python: 'python',
  js: 'javascript', javascript: 'javascript', node: 'javascript', nodejs: 'javascript',
  ts: 'typescript', typescript: 'typescript',  // type-stripped before execution
  rb: 'ruby', ruby: 'ruby',
  cs: 'csharp', csharp: 'csharp',
  'c++': 'cpp', cpp: 'cpp', cc: 'cpp',
  c: 'c',
  go: 'go', golang: 'go',
  rs: 'rust', rust: 'rust',
  php: 'php',
  // Security: remove bash/shell/sh to prevent infinite loops or resource abuse
  // sh: 'bash', shell: 'bash', bash: 'bash',
  java: 'java',
  kt: 'kotlin', kotlin: 'kotlin',
  swift: 'swift',
  r: 'r',
  lua: 'lua',
  perl: 'perl', pl: 'perl',
}

/** Languages that don't need execution at all — skip silently. */
const NON_EXECUTABLE = new Set([
  'json', 'yaml', 'yml', 'toml', 'ini', 'env', 'dockerfile', 'makefile',
  'html', 'css', 'scss', 'sql', 'diff', 'text', 'plaintext', 'markdown', 'md',
  'xml', 'csv',
  // Card-fence languages from MarkdownRenderer — these render as UI cards, not
  // runnable code. Without this, a "run this" prompt on a response that has a
  // card fence before a real code fence would try to execute lang='weather' etc.
  'weather', 'crypto', 'currency', 'sports', 'timezone', 'wiki', 'math', 'calc',
])

const FILE_EXT: Record<string, string> = {
  python: 'py', javascript: 'js', typescript: 'ts', ruby: 'rb', csharp: 'cs',
  cpp: 'cpp', c: 'c', go: 'go', rust: 'rs', php: 'php', java: 'java',
  kotlin: 'kt', swift: 'swift', r: 'r', lua: 'lua', perl: 'pl',
}

export type ExecResult =
  | { ok: true; stdout: string; stderr: string; exitCode: number | null; language: string }
  | { ok: false; error: string }


// ── TypeScript → JavaScript type stripper ────────────────────────────────────
// Removes type annotations so TS code runs in any plain JS runtime.
// Handles the common cases: : Type, <Generic>, as Type, interface/type blocks.
function stripTypeScript(code: string): string {
  // Use a proper character-by-character parser to strip TS types safely.
  // Regex-based stripping is unreliable because `:` appears in ternaries,
  // object literals, switch cases, and labels — not just type annotations.
  let out = ''
  let i   = 0
  const n = code.length
  // Tracks `?` seen at depth 0 that are awaiting their matching `:`.
  // A `:` while this is > 0 closes a ternary, not a type annotation.
  let pendingTernaryColons = 0

  // Skip a TS type expression starting at position i (after the colon/paren).
  // Returns the new index after the type.
  function skipType(pos: number): number {
    let depth = 0  // track <>, [], {}
    while (pos < n) {
      const ch = code[pos]
      if (ch === '<' || ch === '[' || ch === '{') { depth++; pos++; continue }
      if (ch === '>' || ch === ']' || ch === '}') {
        if (depth > 0) { depth--; pos++; continue }
        break
      }
      if (depth === 0) {
        // Stop at characters that cannot appear in a type annotation
        if (/[=;,)\n]/.test(ch)) break
        // Stop at => (arrow function)
        if (ch === '=' && code[pos + 1] === '>') break
        // Stop at ? ( ternary operator — not inside generics)
        if (ch === '?') break
      }
      pos++
    }
    return pos
  }

  while (i < n) {
    // Skip string literals unchanged
    if (code[i] === '"' || code[i] === "'" || code[i] === '`') {
      const q = code[i]
      out += code[i++]
      while (i < n) {
        if (code[i] === '\\') { out += code[i] + code[i + 1]; i += 2; continue }
        out += code[i]
        if (code[i++] === q) break
      }
      continue
    }

    // Skip line comments
    if (code[i] === '/' && code[i + 1] === '/') {
      while (i < n && code[i] !== '\n') out += code[i++]
      continue
    }

    // Skip block comments
    if (code[i] === '/' && code[i + 1] === '*') {
      out += '  '
      i += 2
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++
      i += 2
      continue
    }

    // interface Foo { ... } — remove entirely
    if (code.slice(i).match(/^interface\s+/)) {
      while (i < n && code[i] !== '{') i++
      if (code[i] === '{') {
        let d = 1; i++
        while (i < n && d > 0) { if (code[i] === '{') d++; else if (code[i] === '}') d--; i++ }
      }
      continue
    }

    // type Foo = ... ; — remove entirely
    if (code.slice(i).match(/^type\s+\w/)) {
      while (i < n && code[i] !== ';' && code[i] !== '\n') i++
      if (code[i] === ';') i++
      continue
    }

    // access modifiers
    const mod = code.slice(i).match(/^(public|private|protected|readonly)\s+/)
    if (mod) { i += mod[0].length; continue }

    // Colon — might be type annotation or ternary/label/object
    if (code[i] === ':') {
      if (pendingTernaryColons > 0) {
        // This colon closes an open ternary `?` — not a type annotation.
        pendingTernaryColons--
        out += code[i++]
        continue
      }
      // Look back at what's in `out` (trimmed)
      const prev = out.trimEnd()
      const lastCh = prev[prev.length - 1]
      // After ) or identifier char → likely type annotation on param/return
      if (/[A-Za-z0-9_$\\)]/.test(lastCh)) {
        // Peek ahead — if next non-space is a TS type start character, strip it
        let j = i + 1
        while (j < n && code[j] === ' ') j++
        const ahead = code[j]
        if (/[A-Za-z{(]/.test(ahead)) {
          // Strip the colon + type
          i = skipType(i + 1)
          continue
        }
      }
    }

    // Angle-bracket generics after function name or keyword: fn<T,U>(
    if (code[i] === '<') {
      // Only strip if preceded by an identifier (function/class name)
      const prev = out.trimEnd()
      if (/[A-Za-z0-9_$]$/.test(prev)) {
        // Check if this looks like a generic (contains only type-ish chars)
        let j = i + 1; let d = 1
        while (j < n && d > 0) {
          if (code[j] === '<') d++
          else if (code[j] === '>') d--
          j++
        }
        const inner = code.slice(i + 1, j - 1)
        // If inner has no operators other than |,&,[]  → it's a generic
        if (/^[A-Za-z0-9_$<>\[\]|&,. ]*$/.test(inner)) {
          i = j; continue
        }
      }
    }

    // as Type  (only after value expression, not inside strings already handled)
    if (code[i] === ' ' && code.slice(i).match(/^ as [A-Za-z]/)) {
      let j = i + 4  // skip ' as '
      j = skipType(j)
      i = j
      continue
    }

    // ! non-null assertion before . or [
    if (code[i] === '!' && (code[i + 1] === '.' || code[i + 1] === '[')) {
      i++; continue
    }

    // Ternary `?` (not `?:` optional marker, not `?.` optional chaining)
    if (code[i] === '?' && code[i + 1] !== ':' && code[i + 1] !== '.') {
      pendingTernaryColons++
    }

    out += code[i++]
  }

  // Clean up extra spaces left by removals
  return out.replace(/  +/g, ' ').replace(/ \)/g, ')').replace(/\( /g, '(')
}

/** Run a snippet of code — tries Piston (if configured) then Judge0 CE. */
export async function runPiston(lang: string, code: string, stdin = ''): Promise<ExecResult> {
  let normalized = LANG_ALIASES[lang.trim().toLowerCase()] ?? lang.trim().toLowerCase()
  const isTypeScript = normalized === 'typescript'
  if (isTypeScript) normalized = 'javascript'  // run as JS after stripping types
  if (NON_EXECUTABLE.has(normalized)) {
    return { ok: false, error: `"${lang}" is not an executable language` }
  }

  // ── Try Piston first (self-hosted) ───────────────────────────────────────
  if (PISTON_BASE) {
    let runtimes: Runtime[]
    try { runtimes = await getRuntimes() } catch { runtimes = [] }

    const pistonNorm = normalized  // already mapped to 'javascript'
    const execCode = isTypeScript ? stripTypeScript(code) : code
    const rt = runtimes.find((r) => r.language === pistonNorm || r.aliases?.includes(pistonNorm))

    if (rt) {
      let filename: string
      if (rt.language === 'java') {
        filename = 'Main.java'
      } else {
        const ext = FILE_EXT[rt.language] ?? 'txt'
        filename = `main.${ext}`
      }
      const ctrl = new AbortController()
      const tid = setTimeout(() => ctrl.abort(), 15000)
      try {
        const r = await fetch(`${PISTON_BASE}/execute`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          signal:  ctrl.signal,
          body:    JSON.stringify({
            language:        rt.language,
            version:         rt.version,
            files:           [{ name: filename, content: execCode }],
            stdin,
            run_timeout:     10000,
            compile_timeout: 10000,
          }),
        })
        const j: any = await r.json().catch(() => ({}))
        if (r.ok) {
          const run = j?.run ?? {}
          const compile = j?.compile
          const stderr = [compile?.stderr, run?.stderr].filter(Boolean).join('\n').trim()
          return {
            ok:       true,
            stdout:   String(run?.stdout ?? '').trim(),
            stderr,
            exitCode: typeof run?.code === 'number' ? run.code : null,
            language: rt.language,
          }
        }
        // Piston returned error — fall through to Judge0
        console.warn(`[codeExec] Piston error ${r.status}, falling back to Judge0`)
      } catch (e: any) {
        console.warn(`[codeExec] Piston failed (${e?.message}), falling back to Judge0`)
      } finally {
        clearTimeout(tid)
      }
    }
  }

  // ── Judge0 CE fallback ────────────────────────────────────────────────────
  const langId = JUDGE0_LANG_IDS[normalized]
  if (!langId) return { ok: false, error: `unsupported language: ${lang}` }

  try {
    const j0Code = isTypeScript ? stripTypeScript(code) : code
    return await runJudge0(langId, j0Code, stdin)
  } catch (e: any) {
    const hint = !PISTON_BASE && !JUDGE0_API_KEY
      ? ' Set JUDGE0_RAPIDAPI_KEY (free tier) or PISTON_URL (self-hosted) in your Railway env vars to enable reliable code execution.'
      : ''
    return { ok: false, error: `sandbox unavailable: ${e?.message ?? e}.${hint}` }
  }
}

/** Extract the first fenced code block from text. Returns its language tag
 *  (lowercased, may be empty) and raw code. */
export function extractFirstCodeBlock(text: string): { lang: string; code: string } | null {
  const m = text.match(/```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```/)
  if (!m) return null
  return { lang: (m[1] || '').toLowerCase().trim(), code: m[2] }
}

/** Extract ALL fenced code blocks from text. */
export function extractAllCodeBlocks(text: string): { lang: string; code: string }[] {
  const blocks: { lang: string; code: string }[] = []
  const regex = /```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```/g
  let match
  while ((match = regex.exec(text)) !== null) {
    blocks.push({
      lang: (match[1] || '').toLowerCase().trim(),
      code: match[2],
    })
  }
  return blocks
}

/** Does the user's message indicate they want code actually run, not just written?
 *  Expanded to catch many common natural language requests. */
const RUN_INTENT_RE = /\b(run|execute|test|try|compile|build|verify|debug|check|validate|assess|evaluate|examine|inspect)\s+(it|this|the\s+code|that|the\s+following|the\s+program|the\s+script|this\s+code|that\s+code)?\b|\b(what(?:'s| is| would be)\s+the\s+output|output\s+of\s+(this|the)\s+(code|program|script)|show\s+me\s+the\s+result|let\s+me\s+see|check\s+if\s+this\s+works|does\s+this\s+code\s+work|can\s+you\s+verify|please\s+verify|debug\s+this|test\s+this\s+program|try\s+this\s+out|go\s+ahead|run\s+this\s+in\s+(python|js|javascript|ruby|go|rust|java)|execute\s+this\s+code|test\s+it\s+out|try\s+it\s+out|can\s+you\s+run|please\s+run|write\s+a\s+.*\s+program\s+and\s+show\s+output|reverse\s+a\s+string\s+in\s+javascript|what\s+does\s+this\s+code\s+return|what\s+is\s+the\s+result\s+of|print\s+.*\s+in\s+python)/i

/** Also trigger execution if the user's own message already contains a code block. */
function hasCodeBlockInUserMessage(text: string): boolean {
  return /```[a-zA-Z0-9+#._-]*\n[\s\S]*?```/.test(text)
}

function chunkString(s: string, size: number): string[] {
  const out: string[] = []
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size))
  return out
}

function formatExecOutput(res: ExecResult, blockIndex?: number): string {
  const prefix = blockIndex !== undefined ? `\n\n**Execution result (block ${blockIndex + 1}):**\n` : '\n\n**Execution result:**\n'
  if (!res.ok) {
    // Don't add noise for "this isn't executable code" (e.g. JSON, HTML).
    if (/not an executable language|unsupported language/.test(res.error)) return ''
    return `${prefix}❌ ${res.error}`
  }
  const parts: string[] = []
  if (res.stdout) parts.push(`**Output:**\n\`\`\`\n${res.stdout}\n\`\`\``)
  if (res.stderr) parts.push(`**Errors:**\n\`\`\`\n${res.stderr}\n\`\`\``)
  if (!res.stdout && !res.stderr) {
    parts.push(
      `**Output:** *(no output — the code ran successfully but produced nothing. ` +
      `Add \`console.log()\` / \`print()\` to see a result${res.exitCode ? `; exited with code ${res.exitCode}` : ''})*`
    )
  }
  return prefix + parts.join('\n\n')
}

/** Wrap a council's text stream: pass it through unchanged, and — if the
 *  user explicitly asked to "run"/"execute"/"test" code OR their message
 *  already contained a code block, AND the final answer contains runnable
 *  fenced code blocks — execute ALL runnable blocks for real via Piston
 *  and append a genuine **Output:** block for each at the end.
 *
 *  UX improvement: yields "Running code..." immediately after final answer
 *  before execution, so user sees feedback.
 */
export function withCodeExecution<T>(
  stream: AsyncGenerator<string, T, void>,
  lastUserText: string,
  workflow: string,
): AsyncGenerator<string, T, void> {
  return (async function* () {
    let full = ''
    let result: IteratorResult<string, T>
    while (!(result = await stream.next()).done) {
      full += result.value
      yield result.value
    }

    // Decide whether to execute: either explicit run intent OR user's message contains a code block
    const shouldExec = RUN_INTENT_RE.test(lastUserText) || hasCodeBlockInUserMessage(lastUserText)
    if (shouldExec) {
      const allBlocks = extractAllCodeBlocks(full)
      // Filter to only runnable blocks (skip non-executable languages)
      const runnableBlocks = allBlocks.filter(block => {
        const lang = LANG_ALIASES[block.lang] ?? block.lang
        return !NON_EXECUTABLE.has(lang)
      })
      if (runnableBlocks.length > 0) {
        // Yield a status message so user knows execution is happening
        yield '\n\n*Running code...*\n\n'
        // Execute each runnable block sequentially
        for (let i = 0; i < runnableBlocks.length; i++) {
          const block = runnableBlocks[i]
          try {
            const exec = await runPiston(block.lang, block.code)
            const out = formatExecOutput(exec, runnableBlocks.length > 1 ? i : undefined)
            if (out) for (const chunk of chunkString(out, 200)) yield chunk
          } catch (err) {
            yield `\n\n**Execution error for block ${i + 1}:** sandbox failure\n`
          }
        }
      }
    }

    return result.value
  })()
}
