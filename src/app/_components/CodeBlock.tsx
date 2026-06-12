'use client'

import { useState, useMemo } from 'react'

/** Code block styled as a macOS-style terminal panel.
 *
 *  - Title bar with three traffic-light dots and the language label centred
 *  - Copy button on the title bar (top-right) — flash on success
 *  - Tiny syntax highlighter painting common token classes per-language so
 *    snippets feel alive without dragging in shiki/prism. Strings, numbers,
 *    keywords, comments, and a curated "highlight" word list each get a colour.
 *
 *  Used in /docs and /dashboard/keys.
 */
export default function CodeBlock({
  children,
  lang,
}: {
  children: string
  lang?: string
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(children)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard unavailable */ }
  }

  const highlighted = useMemo(() => highlight(children, lang), [children, lang])

  return (
    <div className="my-4 rounded-xl overflow-hidden border border-border/70 bg-[#0a090c] shadow-card relative">
      {/* Title bar */}
      <div className="flex items-center gap-2 px-3.5 py-2 bg-gradient-to-b from-[#1a181f] to-[#141218] border-b border-border/70">
        <span className="w-3 h-3 rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.4)]" />
        <span className="w-3 h-3 rounded-full bg-[#febc2e] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.4)]" />
        <span className="w-3 h-3 rounded-full bg-[#28c840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.4)]" />
        <span className="flex-1 text-center text-[10px] uppercase tracking-[0.2em] text-ivory/45 font-mono">
          {lang ?? 'code'}
        </span>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy code"
          className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-widest border transition ${
            copied
              ? 'border-success/60 bg-success/10 text-success'
              : 'border-border/70 bg-bg/40 text-ivory/55 hover:text-gold hover:border-bronze/60'
          }`}
        >
          {copied ? '✓ copied' : '⧉ copy'}
        </button>
      </div>

      {/* Body */}
      <pre
        className="font-mono text-[13px] leading-[1.7] p-4 overflow-x-auto text-ivory/85 whitespace-pre"
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />

      {/* Subtle scanline shimmer for terminal feel */}
      <div
        className="pointer-events-none absolute inset-x-0 top-9 h-px"
        style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.06), transparent)' }}
        aria-hidden
      />
    </div>
  )
}

// ─────────────────────── tiny highlighter ───────────────────────
//
// Pragmatic, single-pass. We escape HTML, then run a sequence of regex
// replacements wrapping matches in spans. Order matters: comments + strings
// first so keyword regex doesn't paint inside them.

const COLORS = {
  comment:  '#6b7280',   // dim slate
  string:   '#f0c87d',   // gold
  number:   '#8ab4f8',   // info
  keyword:  '#ff6b35',   // ember
  builtin:  '#c8763d',   // bronze
  flag:     '#f7f0e0',   // ivory (for --flags in bash)
  punct:    '#7a7370',   // grey-bronze
}

const KEYWORDS: Record<string, string[]> = {
  python: ['from','import','def','return','if','elif','else','for','while','in','as','with','class','print','True','False','None','async','await','pass','try','except','raise'],
  ts:     ['import','from','const','let','var','function','return','if','else','for','while','await','async','export','default','new','class','interface','type','extends','implements','public','private'],
  js:     ['import','from','const','let','var','function','return','if','else','for','while','await','async','export','default','new','class','extends'],
  bash:   ['export','curl','echo','set','source','if','then','fi','for','do','done','&&','||'],
  json:   [],
}

const BUILTINS: Record<string, string[]> = {
  python: ['OpenAI','Anthropic','client','model','messages','base_url','api_key','max_tokens','role','content'],
  ts:     ['OpenAI','Anthropic','client','apiKey','baseURL','model','messages','console','log'],
  js:     ['OpenAI','client','model','messages','console','log'],
  bash:   [],
  json:   [],
}

function escape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function highlight(raw: string, lang?: string): string {
  let s = escape(raw)
  const l = (lang ?? '').toLowerCase()

  // 1. Comments — language-specific
  if (l === 'bash' || l === 'shell' || l === 'sh') {
    s = s.replace(/(^|\s)(#[^\n]*)/g, (_, lead, c) => `${lead}<span style="color:${COLORS.comment}">${c}</span>`)
  } else if (l === 'python' || l === 'py') {
    s = s.replace(/(^|\s)(#[^\n]*)/g, (_, lead, c) => `${lead}<span style="color:${COLORS.comment}">${c}</span>`)
  } else if (l === 'ts' || l === 'js' || l === 'tsx' || l === 'jsx') {
    s = s.replace(/(\/\/[^\n]*)/g, (m) => `<span style="color:${COLORS.comment}">${m}</span>`)
    s = s.replace(/(\/\*[\s\S]*?\*\/)/g, (m) => `<span style="color:${COLORS.comment}">${m}</span>`)
  }

  // 2. Strings — single / double / backtick. Match across the line, NOT
  //    across newlines, so unterminated strings don't paint the whole rest
  //    of the file.
  s = s.replace(
    /(&quot;[^&\n]*?&quot;|&#39;[^&\n]*?&#39;|`[^`\n]*?`)/g,
    (m) => `<span style="color:${COLORS.string}">${m}</span>`,
  )

  // 3. Numbers
  s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, `<span style="color:${COLORS.number}">$1</span>`)

  // 4. Bash flags: --debug, -X, etc.
  if (l === 'bash' || l === 'shell' || l === 'sh') {
    s = s.replace(/(^|\s)(-{1,2}[a-zA-Z][\w-]*)/g, (_, lead, flag) => `${lead}<span style="color:${COLORS.flag}">${flag}</span>`)
  }

  // 5. Keywords
  const langKeyKey = (
    l === 'py' ? 'python' :
    l === 'tsx' || l === 'typescript' ? 'ts' :
    l === 'jsx' || l === 'javascript' ? 'js' :
    l === 'sh' || l === 'shell' ? 'bash' :
    l
  )
  const kws = KEYWORDS[langKeyKey] ?? []
  if (kws.length) {
    const re = new RegExp(`\\b(${kws.map(escapeRegex).join('|')})\\b`, 'g')
    s = s.replace(re, `<span style="color:${COLORS.keyword}">$1</span>`)
  }

  // 6. Built-in names (curated per language)
  const builtins = BUILTINS[langKeyKey] ?? []
  if (builtins.length) {
    const re = new RegExp(`\\b(${builtins.map(escapeRegex).join('|')})\\b`, 'g')
    s = s.replace(re, `<span style="color:${COLORS.builtin}">$1</span>`)
  }

  return s
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
