'use client'

import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'
import { codenameFor, toneClasses, type Codename } from '@/lib/codenames'
import MarkdownRenderer from '@/app/_components/MarkdownRenderer'

type Mode = 'fast' | 'balanced' | 'max'

type RoutingEvent = {
  workflow: string
  mode: 'fast' | 'balanced' | 'max'
  eta_seconds: number
  rationale: string
  refined_prompt?: string | null
  original_prompt?: string | null
  refinement_applied?: boolean
  conversation_id?: string
  team: {
    members: string[]
    judge: string
    synthesizer: string | null
  }
}

type MemberStatus = {
  id: string
  codename: Codename
  status: 'pending' | 'running' | 'done' | 'failed'
  startedAt?: number
  finishedAt?: number
  tokens?: number
  error?: string
}

const PRESETS = [
  { label: '√2 irrational',  text: 'Prove √2 is irrational with full detail.' },
  { label: 'JWT vs sessions', text: 'JWT vs server sessions — which one for a 2026 SaaS auth flow? Be concrete.' },
  { label: 'Bach in 8 lines', text: 'Write a Bach-style 8-bar fugue subject in C minor, with chord annotations.' },
  { label: 'Refactor this',   text: 'Refactor:\n\n```js\nfunction f(x){let y=0;for(let i=0;i<x.length;i++){if(x[i]%2==0)y+=x[i];}return y;}\n```\nMake it idiomatic modern TS.' },
]

type PlanInfo = {
  id: string
  name: string
  allowedModes: ('fast' | 'balanced' | 'max')[]
}

export default function PlaygroundClient({
  councilReady,
  balanceCents,
  plan,
  nextPlan,
}: {
  councilReady: boolean
  balanceCents: number
  plan: PlanInfo
  nextPlan: { id: string; name: string } | null
}) {
  // Default to 'fast' — covers 90% of prompts cheaply. Users escalate by
  // clicking 'balanced' or 'max' when they want fan-out + polish.
  const defaultMode: Mode = 'fast'
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<Mode>(defaultMode)
  const [busy, setBusy] = useState(false)
  const [routing, setRouting] = useState<RoutingEvent | null>(null)
  const [members, setMembers] = useState<MemberStatus[]>([])
  const [judge, setJudge] = useState<{ name: string; status: 'pending' | 'running' | 'done'; rationale?: string } | null>(null)
  const [synth, setSynth] = useState<{ name: string; status: 'pending' | 'running' | 'done' } | null>(null)
  const [output, setOutput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<{ ms: number; tokensIn: number; tokensOut: number; cost?: number } | null>(null)
  // C3: prompt-refinement toggle. ON by default = polish; OFF = "ask exactly as I wrote".
  const [useRefined, setUseRefined] = useState(true)
  // C3: expand the smart-routing banner when refinement fires so the user
  // can see the before/after diff without leaving the answer.
  const [routingExpanded, setRoutingExpanded] = useState(false)
  // C4: answer-first layout. Council theater auto-expands while running and
  // auto-collapses to a one-line badge after.
  const [theaterOpen, setTheaterOpen] = useState(false)
  // Conversation memory (multi-turn). Survives the session — clearing
  // resets to a new thread.
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [history, setHistory] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])
  // The user prompt currently being processed (so we can show it as a bubble
  // above the streaming assistant answer before it's pushed into history).
  const [pendingUserMsg, setPendingUserMsg] = useState<string | null>(null)
  // Sidebar: prior conversations belonging to this user.
  type SidebarItem = { id: string; title: string; updatedAt: string }
  const [sidebarConvos, setSidebarConvos] = useState<SidebarItem[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  type Attachment = {
    id: string           // unique key
    name: string         // filename
    dataUrl: string      // base64 data URL (images) or '' (text files)
    kind: 'image' | 'text'
    textContent?: string // content of text files
    preview?: string     // thumbnail (same as dataUrl for images)
  }
  const [attachments, setAttachments] = useState<Attachment[]>([])
  // Images attached to the pending (in-flight) user turn — kept for display
  const [pendingImages, setPendingImages] = useState<string[]>([])

  // True for exactly one React render cycle — the one where we move `output`
  // into `history`. Prevents the streaming slot from briefly rendering
  // alongside its history counterpart, which caused card components (wiki,
  // sports, etc.) to appear twice in the same frame.
  const committedRef = useRef(false)
  const [micActive, setMicActive] = useState(false)
  const recognitionRef = useRef<any>(null)
  const outputRef = useRef<HTMLDivElement>(null)
  // Plain string buffer that mirrors `output` state — used at the end of a
  // run to push the complete assistant answer into history without fighting
  // React closures.
  const outputBufRef = useRef<string>('')
  // Ref on the "council started" anchor so we can scroll the *page* into the
  // answer/workers area as soon as the council kicks off. (outputRef only
  // scrolls the inside of the terminal panel.)
  const arenaAnchorRef = useRef<HTMLDivElement>(null)
  // Tracks whether we've already scrolled once for the current run — reset
  // in send() so each new turn gets exactly one scroll-into-view.
  const arenaScrolledRef = useRef(false)

  // Auto-scroll the output panel to bottom as it streams.
  useEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight
  }, [output])

  // Auto-scroll the chat thread to the latest content as it streams.
  // The arena anchor sits below the active streaming turn — scrolling to it
  // keeps the user's eyes on the answer as new tokens arrive.
  // Guard with arenaScrolledRef so we only scroll ONCE at the start of each
  // new turn (not on every token chunk, which causes jittery scroll fights
  // when the user tries to scroll up to re-read).
  useEffect(() => {
    if (!arenaScrolledRef.current && arenaAnchorRef.current) {
      arenaAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
      arenaScrolledRef.current = true
    }
  }, [output, history, pendingUserMsg])

  // Sidebar — fetch list of past conversations on mount and after each send.
  async function refreshSidebar() {
    try {
      const r = await fetch('/api/playground/conversations')
      if (!r.ok) return
      const j = await r.json()
      setSidebarConvos(j.conversations ?? [])
    } catch { /* ignore */ }
  }
  useEffect(() => { refreshSidebar() }, [])

  // Load a past conversation when the user clicks a sidebar entry.
  async function loadConversation(id: string) {
    // Abort any in-flight send() stream so it stops writing into the
    // state we're about to replace with the loaded conversation.
    abortRef.current?.abort()
    try {
      const r = await fetch(`/api/playground/conversations/${id}`)
      if (!r.ok) return
      const j = await r.json()
      setConversationId(id)
      setHistory(j.messages ?? [])
      setOutput('')
      setRouting(null)
      setMembers([])
      setJudge(null); setSynth(null); setStats(null); setError(null)
      setPendingUserMsg(null)
      outputBufRef.current = ''
    } catch { /* ignore */ }
  }

  async function deleteConversation(id: string) {
    try {
      await fetch(`/api/playground/conversations/${id}`, { method: 'DELETE' })
      setSidebarConvos((c) => c.filter((x) => x.id !== id))
      if (conversationId === id) newConversation()
    } catch { /* ignore */ }
  }

  function toggleMic() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) { alert('Speech recognition is not supported in this browser. Try Chrome or Edge.'); return }
    if (micActive && recognitionRef.current) {
      recognitionRef.current.stop()
      setMicActive(false)
      return
    }
    const rec = new SpeechRecognition()
    rec.continuous = false
    rec.interimResults = false
    rec.lang = '' // auto-detect language
    rec.onstart = () => setMicActive(true)
    rec.onresult = (e: any) => {
      const transcript = Array.from(e.results as SpeechRecognitionResultList)
        .map((r: any) => r[0].transcript).join('')
      setPrompt((p) => p ? p + ' ' + transcript : transcript)
    }
    rec.onerror = () => setMicActive(false)
    rec.onend = () => setMicActive(false)
    recognitionRef.current = rec
    rec.start()
  }

  /** Read a File as a base64 data URL. */
  function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    for (const file of files) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
      if (file.type.startsWith('image/')) {
        const dataUrl = await readAsDataUrl(file)
        setAttachments((a) => [...a, { id, name: file.name, dataUrl, kind: 'image', preview: dataUrl }])
      } else {
        const text = await file.text()
        setAttachments((a) => [...a, { id, name: file.name, dataUrl: '', kind: 'text', textContent: text }])
      }
    }
    e.target.value = '' // allow re-selecting the same file
  }

  async function send() {
    if ((!prompt.trim() && attachments.length === 0) || busy) return
    setBusy(true)
    setError(null); setRouting(null); setMembers([]); setJudge(null); setSynth(null); setOutput('')
    outputBufRef.current = ''
    committedRef.current = false
    setStats(null)
    setRoutingExpanded(false)
    // Allow auto-scroll to fire once for this new run.
    arenaScrolledRef.current = false
    // Auto-open the theater while we're running. We'll auto-collapse on done.
    setTheaterOpen(true)
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const start = Date.now()
    // Build the message content. Text files are appended to the prompt.
    // Images are sent as multimodal array content for the vision model.
    const imageAttachments = attachments.filter((a) => a.kind === 'image')
    const textAttachments  = attachments.filter((a) => a.kind === 'text')

    let textPrompt = prompt
    if (textAttachments.length > 0) {
      textPrompt += '\n\n' + textAttachments.map((a) =>
        `**File: ${a.name}**\n\`\`\`\n${(a.textContent ?? '').slice(0, 50_000)}\n\`\`\``
      ).join('\n\n')
    }
    if (!textPrompt.trim() && imageAttachments.length > 0) textPrompt = 'Describe this.'

    type Part = { type: 'image_url'; image_url: { url: string } } | { type: 'text'; text: string }
    const messageContent: string | Part[] = imageAttachments.length > 0
      ? [
          ...imageAttachments.map((a): Part => ({ type: 'image_url', image_url: { url: a.dataUrl } })),
          { type: 'text', text: textPrompt },
        ]
      : textPrompt

    const userTurn = textPrompt || '(image)'
    const snapshotImages = imageAttachments.map((a) => a.preview ?? a.dataUrl)
    setPrompt('')
    setAttachments([])
    setPendingImages(snapshotImages)
    setPendingUserMsg(userTurn)

    try {
      const r = await fetch('/api/playground/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Send only the new turn; server pulls prior turns from the
          // conversation row using conversation_id.
          messages: [{ role: 'user', content: messageContent }],
          mode,
          useRefined,
          conversation_id: conversationId ?? 'new',
        }),
        signal: ctrl.signal,
      })
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j?.error?.message ?? `HTTP ${r.status}`)
      }
      const reader = r.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let idx: number
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const frame = buf.slice(0, idx).trim()
          buf = buf.slice(idx + 2)
          if (!frame.startsWith('data:')) continue
          const data = frame.slice(5).trim()
          if (data === '[DONE]') continue
          try {
            const obj = JSON.parse(data)
            handleFrame(obj)
          } catch { /* ignore */ }
        }
      }

      setStats((s) => ({ ms: Date.now() - start, tokensIn: s?.tokensIn ?? 0, tokensOut: s?.tokensOut ?? 0, cost: s?.cost }))
      // C4: collapse the theater once the answer is done — answer-first.
      setTheaterOpen(false)
      // Mark as committed BEFORE updating history so the streaming slot
      // hides in the same render cycle — prevents card components from
      // rendering twice (once in the streaming slot, once in history).
      committedRef.current = true
      // Persist the turn to local history so the UI can render the thread.
      // We use a functional setter and capture the latest `output` via ref
      // by re-reading state through the closure (output is in scope above).
      setHistory((h) => [
        ...h,
        { role: 'user', content: userTurn, images: snapshotImages } as any,
        { role: 'assistant', content: outputBufRef.current || '' },
      ])
      setPendingUserMsg(null)
      setPendingImages([])
      setOutput('')  // we moved it into history; clear the streaming slot
      refreshSidebar()
    } catch (e: any) {
      if (e.name !== 'AbortError') setError(e?.message ?? 'Council failed')
    } finally {
      setBusy(false)
      // Reset so the streaming slot is visible again next turn.
      committedRef.current = false
    }
  }

  function newConversation() {
    // Abort any running send() so the old stream doesn't keep writing
    // into the fresh conversation's state.
    abortRef.current?.abort()
    setConversationId(null)
    setHistory([])
    setOutput('')
    setRouting(null)
    setMembers([])
    setJudge(null); setSynth(null); setStats(null); setError(null)
    setTheaterOpen(false)
    setPendingUserMsg(null)
    outputBufRef.current = ''
  }

  function handleFrame(obj: any) {
    if (obj.fm_routing) {
      const r: RoutingEvent = obj.fm_routing
      setRouting(r)
      // Capture the conversation id (always present on every turn). First
      // turn: server minted a new one and sent it; subsequent turns echo it.
      if (r.conversation_id) setConversationId(r.conversation_id)
      // C3: auto-expand the smart-routing banner when a refinement fires,
      // so the user immediately sees the "tightened" badge.
      if (r.refinement_applied) setRoutingExpanded(true)
      setMembers(r.team.members.map((id) => ({
        id,
        codename: codenameFor(id),
        status: 'running' as const,
        startedAt: Date.now(),
      })))
      setJudge({ name: codenameFor(r.team.judge).name, status: 'pending' })
      if (r.team.synthesizer) setSynth({ name: codenameFor(r.team.synthesizer).name, status: 'pending' })
      return
    }
    // OpenAI-style streaming chunks: delta.content
    const delta = obj?.choices?.[0]?.delta?.content
    if (typeof delta === 'string') {
      // First content chunk → mark synth/judge appropriately.
      setSynth((s) => s ? { ...s, status: 'running' } : s)
      setOutput((o) => o + delta)
      outputBufRef.current += delta
    }
    if (obj?.usage) {
      const fm = obj.usage.fm_council
      if (fm) {
        setMembers((curr) => curr.map((m) => {
          const fmMember = fm.members?.find((x: any) => `${x.provider}/${x.model}` === m.id)
          if (!fmMember) return m
          return {
            ...m,
            status: fmMember.ok ? ('done' as const) : ('failed' as const),
            tokens: fmMember.tokensOut,
            error: fmMember.error,
            finishedAt: Date.now(),
          }
        }))
        // Don't claim Themis judged or the Voice spoke if zero drafts existed.
        if (obj.usage.fm_all_failed) {
          setJudge((j) => j ? { ...j, status: 'pending' as const } : j)
          setSynth((s) => s ? { ...s, status: 'pending' as const } : s)
        } else {
          setJudge((j) => j ? { ...j, status: 'done' as const } : j)
          setSynth((s) => s ? { ...s, status: 'done' as const } : s)
        }
      }
      setStats((s) => ({
        ms: s?.ms ?? 0,
        tokensIn: obj.usage.prompt_tokens ?? 0,
        tokensOut: obj.usage.completion_tokens ?? 0,
        cost: obj.usage.fm_cost_cents,
      }))
    }
  }

  if (!councilReady) {
    return (
      <div className="card border-danger/40">
        <h1 className="text-xl font-semibold">Council not configured</h1>
        <p className="mt-2 text-sm text-ivory/60">
          The server admin needs to set <code className="kbd">GROQ_API_KEY</code> and
          <code className="kbd"> GEMINI_API_KEY</code> at minimum. See <code className="kbd">.env.example</code> for the full list.
        </p>
      </div>
    )
  }

  // ── Claude-style chat layout ─────────────────────────────────
  // Top: title bar with thread title + "new chat".
  // Middle: scrollable chat thread (user msgs right-aligned bubble,
  //   assistant msgs left-aligned full-width markdown).
  // Bottom: sticky composer with subtle arena badge above it.
  const hasAnyMessages = history.length > 0 || busy || pendingUserMsg !== null || output.length > 0
  const arenaLabel = routing ? (WORKFLOW_LABELS[routing.workflow] ?? routing.workflow) : null
  const modeLabel = routing ? MODE_LABELS[routing.mode] : null

  return (
    <div className="flex gap-4 h-[calc(100vh-6rem)] -mt-2">
      {/* ── Sidebar ────────────────────────────────────────────── */}
      <aside className={`${sidebarOpen ? 'w-64' : 'w-12'} shrink-0 flex flex-col transition-all duration-200 border-r border-border/40 pr-3`}>
        <div className="flex items-center gap-2 pb-3">
          <button
            type="button"
            onClick={() => setSidebarOpen((x) => !x)}
            className="w-7 h-7 rounded-md border border-border hover:border-bronze/60 text-ivory/60 hover:text-gold transition flex items-center justify-center text-sm"
            aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}>
            {sidebarOpen ? '⇤' : '⇥'}
          </button>
          {sidebarOpen && (
            <button
              type="button"
              onClick={newConversation}
              className="flex-1 flex items-center justify-center gap-2 text-xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-md border border-bronze/40 bg-bronze/10 text-gold hover:bg-bronze/20 transition">
              <span className="text-base leading-none">＋</span> new chat
            </button>
          )}
        </div>

        {sidebarOpen && (
          <div className="flex-1 overflow-y-auto space-y-3 pb-2">
            {(() => {
              const groups: Record<string, SidebarItem[]> = { Today: [], 'Last 7 days': [], Older: [] }
              const now = Date.now()
              for (const c of sidebarConvos) {
                const age = now - new Date(c.updatedAt).getTime()
                if (age < 24 * 3600 * 1000) groups['Today'].push(c)
                else if (age < 7 * 24 * 3600 * 1000) groups['Last 7 days'].push(c)
                else groups['Older'].push(c)
              }
              return Object.entries(groups).map(([label, items]) => items.length === 0 ? null : (
                <div key={label}>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-ivory/35 mb-1 px-1">{label}</div>
                  <ul className="space-y-0.5">
                    {items.map((c) => (
                      <li key={c.id} className="group flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => loadConversation(c.id)}
                          className={`flex-1 min-w-0 text-left text-xs px-2 py-1.5 rounded-md transition truncate ${
                            conversationId === c.id
                              ? 'bg-bronze/20 text-gold border border-bronze/40'
                              : 'text-ivory/70 hover:bg-panel2 hover:text-ivory'
                          }`}>
                          {c.title.slice(0, 40) || 'New conversation'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); deleteConversation(c.id) }}
                          className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded text-[10px] text-ivory/40 hover:text-danger transition"
                          aria-label="Delete conversation">✕</button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            })()}
            {sidebarConvos.length === 0 && (
              <div className="text-center text-[11px] text-ivory/30 italic py-8">No chats yet.<br/>Start one below.</div>
            )}
          </div>
        )}
      </aside>

      {/* ── Main chat column ──────────────────────────────────── */}
      <div className="flex flex-col flex-1 min-w-0">
      {/* ── Top bar ───────────────────────────────────────────── */}
      <div className="flex items-center gap-3 pb-3 border-b border-border/40">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-bronze font-display text-lg">⚔</span>
          <div className="text-sm text-ivory/85 truncate">
            {history.length > 0 ? (history[0]?.content.slice(0, 60) || 'Conversation') : 'New conversation'}
          </div>
          <span className="text-ivory/30 text-xs">·</span>
          <span className="text-[10px] font-mono uppercase tracking-wider text-ivory/40 shrink-0">
            tier: <span className="text-bronze">{plan.name}</span>
          </span>
        </div>
        {(history.length > 0 || conversationId) && (
          <button
            type="button"
            onClick={newConversation}
            className="text-xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-md border border-border text-ivory/60 hover:text-gold hover:border-bronze/60 transition shrink-0"
          >
            + new chat
          </button>
        )}
      </div>

      {/* ── Chat thread (scrollable) ──────────────────────────── */}
      <div className="flex-1 overflow-y-auto py-6 space-y-6">
        {!hasAnyMessages && (
          <div className="text-center py-20 text-ivory/40">
            <div className="text-5xl mb-3 opacity-40">⚔</div>
            <h2 className="text-2xl text-ivory/70 font-display mb-2">Ask the council.</h2>
            <p className="text-sm">A direct answer is better than a confident lie.</p>
            <div className="mt-6 flex flex-wrap gap-2 justify-center">
              {PRESETS.slice(0, 4).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setPrompt(p.text)}
                  className="text-[11px] px-3 py-1.5 rounded-md border border-border hover:border-bronze/60 text-ivory/60 hover:text-gold font-mono transition"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Prior turns in this thread */}
        {history.map((m, i) => <ChatBubble key={i} role={m.role} content={m.content} images={(m as any).images} />)}

        {/* Active streaming turn — the just-sent user prompt + the answer
            being streamed. Stays visible until the run finishes and the
            pair is promoted into history (then we clear `output`). */}
        {(busy || pendingUserMsg) && !committedRef.current && (
          <>
            {pendingUserMsg && (
              <ChatBubble role="user" content={pendingUserMsg} images={pendingImages} />
            )}

            <div>
              {/* Tiny arena badge — shows skill the council is using,
                  Claude-style "tools used" line. No model names, no workers. */}
              {arenaLabel && (
                <div className="flex items-center gap-2 text-[11px] font-mono text-ivory/50 mb-2">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                  <span>using</span>
                  <span className="text-accent">{arenaLabel}</span>
                  <span className="text-ivory/30">·</span>
                  <span className="text-bronze">{modeLabel}</span>
                  {routing?.refinement_applied && (
                    <>
                      <span className="text-ivory/30">·</span>
                      <span className="text-accent">✨ prompt polished</span>
                    </>
                  )}
                  {busy && <span className="text-ivory/30 ml-1">~{routing?.eta_seconds ?? '?'}s</span>}
                </div>
              )}

              {output ? (
                <div className="text-[15px] leading-7 text-ivory/90">
                  <MarkdownRenderer source={output} isStreaming={busy} />
                  {busy && <span className="caret"></span>}
                </div>
              ) : busy ? (
                <div className="flex items-center gap-2 text-ivory/45 text-sm italic">
                  <span className="caret"></span>
                  thinking…
                </div>
              ) : error ? (
                <div className="text-danger text-sm">{error}</div>
              ) : null}

              {/* Per-message footer: stats + copy. Only after the answer finishes. */}
              {stats && !busy && output && (
                <div className="mt-3 flex items-center gap-3 text-[11px] font-mono text-ivory/40">
                  <button
                    type="button"
                    onClick={() => { navigator.clipboard.writeText(output).catch(() => {}) }}
                    className="hover:text-gold transition"
                  >
                    ⧉ copy
                  </button>
                  <span className="text-ivory/30">·</span>
                  <span>{(stats.ms / 1000).toFixed(1)}s</span>
                  <span className="text-ivory/30">·</span>
                  <span>{stats.tokensIn} → {stats.tokensOut} tok</span>
                  {stats.cost != null && (
                    <>
                      <span className="text-ivory/30">·</span>
                      <span className="text-accent">${(stats.cost / 100).toFixed(4)}</span>
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        <div ref={arenaAnchorRef} />
      </div>

      {/* ── Composer (sticky bottom) ───────────────────────────── */}
      <div className="border-t border-border/40 pt-4 pb-2">
        <div className="rounded-2xl border border-border bg-panel2/40 focus-within:border-bronze/60 transition">
          {/* Attachment preview strip — shown above textarea when files are queued */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5 pb-1">
              {attachments.map((a) => (
                <div key={a.id} className="relative group flex items-center rounded-lg border border-border/50 bg-panel2/60 overflow-hidden">
                  {a.kind === 'image'
                    ? <img src={a.preview} alt={a.name} className="h-12 w-12 object-cover rounded-lg" />
                    : <span className="text-[9px] font-mono text-ivory/60 px-2 py-1 max-w-[80px] truncate">{a.name}</span>
                  }
                  <button
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-bg/90 text-ivory/60 hover:text-danger text-[10px] leading-none flex items-center justify-center"
                    aria-label="Remove">×</button>
                </div>
              ))}
            </div>
          )}
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={hasAnyMessages ? 'Reply to Achilles…' : 'Ask the council anything…'}
            rows={Math.min(6, Math.max(1, prompt.split('\n').length))}
            className="w-full bg-transparent px-4 pt-3 pb-1 text-sm text-ivory/90 placeholder:text-ivory/30 outline-none resize-none"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
            }}
          />
          <div className="flex items-center gap-2 px-3 pb-2">
            <div className="flex items-center gap-1">
              {(['fast','balanced','max'] as Mode[]).map((m) => (
                <ModeButton
                  key={m}
                  value={m}
                  active={mode === m}
                  locked={!plan.allowedModes.includes(m as 'fast'|'balanced'|'max')}
                  planName={plan.name}
                  nextPlanName={nextPlan?.name ?? null}
                  onClick={() => setMode(m)}
                />
              ))}
            </div>
            <div className="flex-1" />
            <span className="text-[10px] font-mono text-ivory/35 hidden sm:inline">
              balance <span className="text-gold">${(balanceCents / 100).toFixed(2)}</span>
              {' · '}
              <span className="text-ivory/40">↵ send, ⇧↵ newline</span>
            </span>
            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.py,.js,.ts,.jsx,.tsx,.json,.csv,.xml,.html,.css,.java,.c,.cpp,.go,.rs,.rb,.php,.swift,.sh,.yaml,.toml"
              className="hidden"
              onChange={handleFileSelect}
            />
            {/* Plus / attach button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach file or image"
              title="Attach image or file"
              className="w-9 h-9 rounded-lg flex items-center justify-center transition border bg-border/30 text-ivory/50 border-border/40 hover:bg-border/50 hover:text-ivory/80 text-lg font-light">
              +
            </button>
            {/* Mic button */}
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micActive ? 'Stop recording' : 'Start voice input'}
              title={micActive ? 'Stop recording' : 'Voice input'}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition border ${
                micActive
                  ? 'bg-danger/20 text-danger border-danger/40 animate-pulse'
                  : 'bg-border/30 text-ivory/50 border-border/40 hover:bg-border/50 hover:text-ivory/80'
              }`}>
              {micActive ? '⬛' : '🎤'}
            </button>
            <button
              onClick={busy ? () => abortRef.current?.abort() : send}
              disabled={!prompt.trim() && !busy}
              aria-label={busy ? 'Stop' : 'Send'}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition ${
                busy
                  ? 'bg-danger/20 text-danger hover:bg-danger/30 border border-danger/40'
                  : prompt.trim()
                    ? 'bg-bronze text-bg hover:bg-gold'
                    : 'bg-border/40 text-ivory/30 cursor-not-allowed'
              }`}>
              {busy ? '■' : '↑'}
            </button>
          </div>
        </div>
        <div className="text-center text-[10px] text-ivory/35 mt-2 font-mono">
          Achilles is AI and can make mistakes. Double-check responses.
        </div>
      </div>
      </div>
    </div>
  )
}

/** A single message bubble. User messages right-align in a subtle pill;
 *  assistant messages left-align full-width with Markdown styling. */
function ChatBubble({ role, content, pending, images }: {
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  pending?: boolean
  images?: string[]
}) {
  if (role === 'user') {
    return (
      <div className="flex justify-end mb-1">
        <div className="max-w-[80%] flex flex-col gap-2 items-end">
          {images && images.length > 0 && (
            <div className="flex flex-wrap gap-1.5 justify-end">
              {images.map((src, i) => (
                <img
                  key={i} src={src} alt="attachment"
                  className="max-h-52 max-w-[280px] rounded-xl border border-border/50 object-contain bg-panel2/60"
                />
              ))}
            </div>
          )}
          {content && content !== '(image)' && (
            <div className={`px-4 py-2.5 rounded-2xl rounded-tr-md text-sm whitespace-pre-wrap break-words ${
              pending
                ? 'bg-bronze/15 border border-bronze/40 text-ivory/85'
                : 'bg-panel2 border border-border text-ivory/90'
            }`}>
              {content}
            </div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="text-[15px] leading-7 text-ivory/90">
      <MarkdownRenderer source={content} />
    </div>
  )
}

function MemberRow({ m }: { m: MemberStatus }) {
  const elapsed = m.startedAt ? ((m.finishedAt ?? Date.now()) - m.startedAt) / 1000 : 0
  const c = m.codename
  const t = toneClasses(c.tone)
  const running = m.status === 'running'
  const done    = m.status === 'done'
  return (
    <div className={`card py-3 px-4 flex items-center gap-3 relative overflow-hidden transition-all duration-300 ${
      running ? 'border-bronze/50 shadow-glow' : done ? 'border-success/30' : ''
    }`}>
      {running && (
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 bottom-0 w-1/3 bg-gradient-to-r from-transparent via-bronze/15 to-transparent animate-sweep" />
        </div>
      )}
      {/* Avatar — glows ember while running, fades to its tone when done */}
      <div
        className={`relative flex items-center justify-center w-10 h-10 rounded-md font-display text-xl transition-all duration-300 ${
          running ? 'border-2 animate-pulse-glow' : 'border'
        } ${t.border} ${t.text}`}
        style={{
          background: running ? `linear-gradient(135deg, ${getRgbAlpha(c.tone, 0.18)}, ${getRgbAlpha(c.tone, 0.04)})` : 'rgba(8,7,10,0.6)',
        }}
      >
        {c.glyph}
        {running && (
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-bronze animate-pulse" />
        )}
      </div>
      <div className="flex-1 min-w-0 relative">
        <div className="flex items-center gap-2">
          <span className={`font-display text-base ${t.text} leading-tight`}>{c.name}</span>
          <StatusDot status={m.status} />
        </div>
        <div className="font-mono text-[10px] text-ivory/45 uppercase tracking-wider truncate">{c.archetype}</div>
      </div>
      <div className="text-right relative">
        <div className={`text-xs font-mono ${
          done ? 'text-success' :
          m.status === 'failed' ? 'text-danger' :
          running ? 'text-bronze' : 'text-ivory/40'
        }`}>
          {done && '✓ answered'}
          {m.status === 'failed' && '✕ silent'}
          {running && `${elapsed.toFixed(1)}s thinking`}
          {m.status === 'pending' && '… waiting'}
        </div>
        {done && m.tokens != null && (
          <div className="text-[10px] font-mono text-ivory/40">{m.tokens} tok</div>
        )}
        {m.status === 'failed' && m.error && (
          <div className="text-[10px] font-mono text-danger/60 truncate max-w-[180px]" title={m.error}>
            {prettyError(m.error)}
          </div>
        )}
      </div>
    </div>
  )
}

function PipelineRow({ label, value, status, icon }: { label: string; value: string; status: 'pending' | 'running' | 'done'; icon: string }) {
  return (
    <div className={`card py-3 px-4 flex items-center gap-3 ${
      status === 'running' ? 'border-bronze/40' : status === 'done' ? 'border-success/30' : ''
    }`}>
      <div className="w-8 h-8 flex items-center justify-center text-lg text-gold">{icon}</div>
      <div className="flex-1">
        <div className="font-mono text-[10px] text-ivory/40 uppercase tracking-wider">{label}</div>
        <div className="font-mono text-sm text-ivory">{value}</div>
      </div>
      <div className={`text-xs font-mono ${
        status === 'done' ? 'text-success' : status === 'running' ? 'text-bronze' : 'text-ivory/40'
      }`}>
        {status === 'done' ? '✓' : status === 'running' ? '…' : '·'}
      </div>
    </div>
  )
}

function StatusDot({ status }: { status: 'pending' | 'running' | 'done' | 'failed' }) {
  if (status === 'running') return <span className="live-dot" />
  if (status === 'done')    return <span className="w-2 h-2 rounded-full bg-success" />
  if (status === 'failed')  return <span className="w-2 h-2 rounded-full bg-danger" />
  return <span className="w-2 h-2 rounded-full bg-ivory/30" />
}

/** Workflow ids → mythic-flavoured labels. Keep them short — they go in a tag. */
const WORKFLOW_LABELS: Record<string, string> = {
  trivial:         'Skirmish',
  chat:            'Council Chamber',
  short_code:      'Forge',
  big_code:        'Great Forge',
  research:        'Library of Alexandria',
  deep_reasoning:  'Oracle\'s Chamber',
  math:            'Geometers\' Hall',
  creative:        'Muses\' Atelier',
  long_context:    'Akashic Vault',
  vision:          'Watchtower',
  translation:     'Tower of Babel',
  tool_call:       'Armoury',
}

const MODE_LABELS: Record<string, string> = {
  fast:     '◔ swift',
  balanced: '◑ measured',
  max:      '● convened',
}

/** Strip our internal `[provider/model]` prefix from error messages so the
 *  user sees the real upstream reason ("Insufficient quota", "Model not
 *  found", "Bad Request") instead of the noisy wrapper. */
function prettyError(s: string): string {
  return s.replace(/^\[[^\]]+\]\s*/, '').slice(0, 60)
}

/** Tone → rgba(...) string. Used for the avatar gradient while a champion
 *  is running. Kept in sync with lib/codenames.ts toneClasses. */
function getRgbAlpha(tone: Codename['tone'], alpha: number): string {
  const rgb = {
    ember:   '255,107,53',
    gold:    '240,200,125',
    bronze:  '200,118,61',
    info:    '138,180,248',
    success: '52,211,153',
    ivory:   '247,240,224',
  }[tone] ?? '247,240,224'
  return `rgba(${rgb}, ${alpha})`
}

/** Mode picker pill with plan-gating. Locked modes render dimmed + a tooltip
 *  on hover/focus telling the user which tier unlocks them. Clicks are
 *  swallowed and a small ember pulse fires to acknowledge the rejection. */
function ModeButton({
  value, active, locked, planName, nextPlanName, onClick,
}: {
  value: Mode
  active: boolean
  locked: boolean
  planName: string
  nextPlanName: string | null
  onClick: () => void
}) {
  const [pulse, setPulse] = useState(false)
  const tooltipText = locked
    ? nextPlanName
      ? `Upgrade to ${nextPlanName} to use ${value}`
      : `Upgrade your tier to use ${value}`
    : null

  const handleClick = () => {
    if (locked) {
      setPulse(true)
      setTimeout(() => setPulse(false), 600)
      return
    }
    onClick()
  }

  return (
    <span className="relative group inline-flex">
      <button
        type="button"
        onClick={handleClick}
        aria-disabled={locked}
        title={tooltipText ?? undefined}
        className={`px-3 py-1.5 rounded-md text-xs font-mono uppercase tracking-wider border transition relative overflow-hidden ${
          locked
            ? 'border-border/60 text-ivory/25 cursor-not-allowed bg-bg/40'
            : active
              ? 'border-accent text-accent bg-accent/10'
              : 'border-border text-ivory/60 hover:text-ivory hover:border-borderHi'
        } ${pulse ? 'ring-2 ring-danger/50' : ''}`}>
        {locked && <span className="mr-1">🔒</span>}
        {value}
      </button>
      {locked && tooltipText && (
        <span
          role="tooltip"
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-9 z-30 whitespace-nowrap rounded-md px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider bg-bg border border-bronze/60 text-gold opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition shadow-glow">
          {tooltipText}
        </span>
      )}
    </span>
  )
}
