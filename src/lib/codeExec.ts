// Code execution sandbox — backed by the free public Piston API
// (https://github.com/engineer-man/piston, hosted at emkc.org).
//
// Why Piston instead of Docker/dockerode:
//   Railway services run in containers WITHOUT access to a Docker socket —
//   `docker.createContainer(...)` will fail there (no /var/run/docker.sock,
//   no privileged mode on standard plans). Piston gives us the same outcome
//   (real, isolated, resource-limited execution of arbitrary code in dozens
//   of languages) over a plain HTTPS call, with zero infra to run ourselves.
//
// Two entry points:
//   - `runPiston(lang, code)`           — low-level execute
//   - `withCodeExecution(stream, ...)`  — wraps a council stream and appends
//     a real **Output:** block when the user asked to "run"/"execute" code
//     and the final answer contains a runnable fenced code block.

const PISTON_BASE = process.env.PISTON_URL?.replace(/\/$/, '') || 'https://emkc.org/api/v2/piston'

type Runtime = { language: string; version: string; aliases?: string[] }

let runtimesCache: Runtime[] | null = null
let runtimesCachedAt = 0

async function getRuntimes(): Promise<Runtime[]> {
  const now = Date.now()
  if (runtimesCache && now - runtimesCachedAt < 60 * 60 * 1000) return runtimesCache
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

/** Map common fenced-code-block language tags to Piston language names. */
const LANG_ALIASES: Record<string, string> = {
  py: 'python', python3: 'python', python: 'python',
  js: 'javascript', javascript: 'javascript', node: 'javascript', nodejs: 'javascript',
  ts: 'typescript', typescript: 'typescript',
  rb: 'ruby', ruby: 'ruby',
  cs: 'csharp', csharp: 'csharp',
  'c++': 'cpp', cpp: 'cpp', cc: 'cpp',
  c: 'c',
  go: 'go', golang: 'go',
  rs: 'rust', rust: 'rust',
  php: 'php',
  sh: 'bash', shell: 'bash', bash: 'bash',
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
  cpp: 'cpp', c: 'c', go: 'go', rust: 'rs', php: 'php', bash: 'sh', java: 'java',
  kotlin: 'kt', swift: 'swift', r: 'r', lua: 'lua', perl: 'pl',
}

export type ExecResult =
  | { ok: true; stdout: string; stderr: string; exitCode: number | null; language: string }
  | { ok: false; error: string }

/** Run a snippet of code in an isolated Piston container. ~10s budget. */
export async function runPiston(lang: string, code: string, stdin = ''): Promise<ExecResult> {
  const normalized = LANG_ALIASES[lang.trim().toLowerCase()] ?? lang.trim().toLowerCase()
  if (NON_EXECUTABLE.has(normalized)) {
    return { ok: false, error: `"${lang}" is not an executable language` }
  }

  let runtimes: Runtime[]
  try {
    runtimes = await getRuntimes()
  } catch (e: any) {
    return { ok: false, error: `sandbox unavailable: ${e?.message ?? e}` }
  }

  const rt = runtimes.find((r) => r.language === normalized || r.aliases?.includes(normalized))
  if (!rt) return { ok: false, error: `unsupported language: ${lang}` }

  const ext = FILE_EXT[rt.language] ?? 'txt'
  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), 15000)
  try {
    const r = await fetch(`${PISTON_BASE}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        language: rt.language,
        version: rt.version,
        files: [{ name: `main.${ext}`, content: code }],
        stdin,
        run_timeout: 10000,
        compile_timeout: 10000,
      }),
    })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok) return { ok: false, error: j?.message ?? `HTTP ${r.status}` }
    const run = j?.run ?? {}
    const compile = j?.compile
    const stderr = [compile?.stderr, run?.stderr].filter(Boolean).join('\n').trim()
    return {
      ok: true,
      stdout: String(run?.stdout ?? '').trim(),
      stderr,
      exitCode: typeof run?.code === 'number' ? run.code : null,
      language: rt.language,
    }
  } catch (e: any) {
    return { ok: false, error: e?.name === 'AbortError' ? 'execution timed out (15s)' : (e?.message ?? String(e)) }
  } finally {
    clearTimeout(tid)
  }
}

/** Extract the first fenced code block from text. Returns its language tag
 *  (lowercased, may be empty) and raw code. */
export function extractFirstCodeBlock(text: string): { lang: string; code: string } | null {
  const m = text.match(/```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```/)
  if (!m) return null
  return { lang: (m[1] || '').toLowerCase().trim(), code: m[2] }
}

/** Does the user's message indicate they want code actually run, not just written? */
const RUN_INTENT_RE = /\b(run|execute|test)\s+(it|this|the\s+code|that)\b|\b(run|execute)\s+(this|the\s+following)?\s*(python|js|javascript|code|script|program)?\b|what(?:'s| is| would be)\s+the\s+output|output\s+of\s+(this|the)\s+(code|program|script)|try\s+(it|this)\s+out/i

/** Workflows where running code makes sense. */
const EXEC_WORKFLOWS = new Set(['short_code', 'big_code', 'math', 'deep_reasoning', 'tool_call'])

function chunkString(s: string, size: number): string[] {
  const out: string[] = []
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size))
  return out
}

function formatExecOutput(res: ExecResult): string | null {
  if (!res.ok) {
    // Don't add noise for "this isn't executable code" (e.g. JSON, HTML).
    if (/not an executable language|unsupported language/.test(res.error)) return null
    return `\n\n**Execution failed:** ${res.error}`
  }
  const parts: string[] = []
  if (res.stdout) parts.push(`**Output:**\n\`\`\`\n${res.stdout}\n\`\`\``)
  if (res.stderr) parts.push(`**Errors:**\n\`\`\`\n${res.stderr}\n\`\`\``)
  if (!res.stdout && !res.stderr) {
    parts.push(`**Output:** *(no output${res.exitCode ? `, exited with code ${res.exitCode}` : ''})*`)
  }
  return '\n\n' + parts.join('\n\n')
}

/** Wrap a council's text stream: pass it through unchanged, and — if the
 *  user explicitly asked to "run"/"execute"/"test" code and the final
 *  answer contains a runnable fenced code block — execute it for real via
 *  Piston and append a genuine **Output:** block at the end. */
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

    if (EXEC_WORKFLOWS.has(workflow) && RUN_INTENT_RE.test(lastUserText)) {
      const block = extractFirstCodeBlock(full)
      if (block && block.lang && !NON_EXECUTABLE.has(block.lang)) {
        try {
          const exec = await runPiston(block.lang, block.code)
          const out = formatExecOutput(exec)
          if (out) for (const chunk of chunkString(out, 200)) yield chunk
        } catch {
          // Sandbox hiccup — don't break the response over it.
        }
      }
    }

    return result.value
  })()
}
