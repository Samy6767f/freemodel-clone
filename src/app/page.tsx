import Link from 'next/link'
import { getUserOrNull } from '@/lib/auth'
import { getBaseUrl } from '@/lib/url'
import ChampionRoster from './_components/ChampionRoster'

export default async function Home() {
  const user = await getUserOrNull()
  const appUrl = getBaseUrl()

  return (
    <main className="min-h-screen flex flex-col relative overflow-hidden">
      {/* Background grid + radial glow */}
      <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
      <div
        className="absolute inset-x-0 top-0 h-[600px] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 800px 400px at 50% 0%, rgba(255,107,53,0.20), transparent 60%)',
        }}
        aria-hidden
      />

      {/* ─── Nav ────────────────────────────────────── */}
      <nav className="sticky top-0 z-20 border-b border-border/60 backdrop-blur-xl bg-bg/60">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <BrandMark />
          <div className="flex items-center gap-2">
            {user ? (
              <Link href="/dashboard" className="btn btn-primary">Dashboard</Link>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost">Sign in</Link>
                <Link href="/login?ref=" className="btn btn-primary">Get started</Link>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* ─── Hero ───────────────────────────────────── */}
      <section className="relative">
        <div className="max-w-6xl mx-auto px-6 pt-24 pb-16 grid lg:grid-cols-5 gap-10 items-center">
          <div className="lg:col-span-3">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-bronze/30 bg-bronze/5 text-xs font-mono text-gold mb-7">
              <span className="live-dot" />
              <span className="tracking-[0.15em]">15 CHAMPIONS · 12 ARENAS · ONE JUDGE</span>
            </div>

            <h1 className="display text-6xl md:text-7xl lg:text-[5.5rem] leading-[0.95]">
              Many minds.<br />
              <span className="italic text-transparent bg-clip-text bg-gradient-to-br from-accent via-bronze to-gold">
                One answer.
              </span>
            </h1>

            <p className="mt-8 text-lg text-ivory/70 leading-relaxed max-w-xl">
              A council of named champions — <span className="text-gold">Achilles, Oracle, Vulcan, Pythia, Zeus</span> and more —
              debate your prompt in parallel. <span className="italic">Themis</span> judges.
              <span className="italic"> The Voice</span> sings the verdict.
              <span className="text-gold"> One answer. Stronger than any single mind.</span>
            </p>

            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/login" className="btn btn-primary px-6 py-3 text-base">
                Start free · $1 credit →
              </Link>
              <Link href="#how-it-works" className="btn btn-secondary px-6 py-3 text-base">
                Watch the council work
              </Link>
            </div>

            <div className="mt-8 flex items-center gap-6 text-xs text-ivory/40 font-mono">
              <span>● no Anthropic key</span>
              <span>● no OpenAI key</span>
              <span>● crypto + UPI</span>
            </div>
          </div>

          {/* Hero terminal */}
          <div className="lg:col-span-2">
            <HeroTerminal appUrl={appUrl} />
          </div>
        </div>
      </section>

      {/* ─── How it works (the council theatre diagram) ── */}
      <section id="how-it-works" className="relative border-t border-border/60 py-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-12">
            <div className="eyebrow mb-3">the roster</div>
            <h2 className="display text-4xl md:text-5xl">
              Seventeen champions. <span className="italic text-gold">One squad.</span>
            </h2>
            <p className="mt-3 text-ivory/60 max-w-2xl mx-auto">
              Each champion specialises. Hover any portrait and their crew of the same archetype lights up.
              The router picks the right ones in 0.3 seconds.
            </p>
          </div>

          <ChampionRoster />

          <div className="mt-24 text-center">
            <details className="inline-block">
              <summary className="text-xs font-mono text-ivory/45 hover:text-gold cursor-pointer uppercase tracking-widest">
                see the full pipeline →
              </summary>
              <div className="mt-8">
                <CouncilDiagram />
              </div>
            </details>
          </div>
        </div>
      </section>

      {/* ─── 12 arenas ─────────────────────────────── */}
      <section className="relative border-t border-border/60 py-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="mb-12">
            <div className="eyebrow mb-3">the twelve arenas</div>
            <h2 className="display text-4xl md:text-5xl">
              Different battles. <span className="italic text-gold">Different champions.</span>
            </h2>
            <p className="mt-3 text-ivory/55 max-w-2xl">
              Every prompt is read by a swift Herald, then dispatched to the arena best suited to win.
              No two arenas convene the same champions.
            </p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            {WORKFLOWS.map((w) => (
              <div key={w.name} className="card hover:card-glow transition-all group cursor-default">
                <div className="flex items-start gap-3">
                  <div className="text-2xl">{w.glyph}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-ivory font-medium tracking-tight">{w.name}</div>
                    <div className="mt-1 text-xs text-ivory/50 font-mono leading-relaxed">{w.team}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Depth ladder ──────────────────────────── */}
      <section className="relative border-t border-border/60 py-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="mb-12">
            <div className="eyebrow mb-3">depth modes</div>
            <h2 className="display text-4xl md:text-5xl">
              You decide how <span className="italic text-gold">hard</span> we think.
            </h2>
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            <DepthCard
              tier="fast"
              latency="~1–2s"
              desc="One champion answers. No debate. Built for trivia, chat, snippets."
              members="1 voice"
            />
            <DepthCard
              tier="balanced"
              latency="~5–10s"
              desc="Three champions race in parallel. Themis judges. The strongest answer ships."
              members="3 voices + judge"
              recommended
            />
            <DepthCard
              tier="max"
              latency="~15–25s"
              desc="Five champions debate. The Tribunal ranks them. The Voice sings their best as one."
              members="5 voices + judge + Voice"
            />
          </div>
        </div>
      </section>

      {/* ─── Steps ──────────────────────────────────── */}
      <section className="relative border-t border-border/60 py-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="grid md:grid-cols-3 gap-6">
            {[
              ['01', 'Forge an account', 'Email OTP. No password. $1 on signup.'],
              ['02', 'Mint a key',       'Drop into any OpenAI or Anthropic SDK. base_url = ours, model = achilles.'],
              ['03', 'Top up',           'Bitcoin, USDT, SOL, TRX, BNB — or UPI for India.'],
            ].map(([n, t, b]) => (
              <div key={n} className="card">
                <div className="font-display text-5xl text-bronze/60 leading-none">{n}</div>
                <div className="mt-4 text-ivory font-medium">{t}</div>
                <div className="mt-1.5 text-sm text-ivory/55">{b}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Footer ─────────────────────────────────── */}
      <footer className="relative border-t border-border/60 py-10">
        <div className="max-w-6xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-3 text-sm text-ivory/40">
          <div className="flex items-center gap-2">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent" />
            Achilles · council AI gateway · {new Date().getFullYear()}
          </div>
          <div className="flex items-center gap-4 font-mono text-xs">
            <Link href="/plans" className="hover:text-gold">plans</Link>
            <Link href="/docs" className="hover:text-gold">docs</Link>
            <Link href="/login" className="hover:text-gold">login</Link>
            <Link href="/dashboard/contact" className="hover:text-gold">contact</Link>
          </div>
        </div>
      </footer>
    </main>
  )
}

/* ──────────────────── components ──────────────────── */

function BrandMark() {
  return (
    <Link href="/" className="group flex items-center gap-2.5">
      <div className="relative w-7 h-7 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-lg font-bold shadow-glow">
        Α
      </div>
      <div>
        <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
        <div className="text-[10px] text-ivory/40 font-mono tracking-[0.15em] leading-none mt-0.5">
          COUNCIL · AI
        </div>
      </div>
    </Link>
  )
}

function HeroTerminal({ appUrl }: { appUrl: string }) {
  return (
    <div className="card card-glow font-mono text-sm overflow-hidden">
      <div className="flex items-center gap-1.5 -mt-1 -mx-1 mb-3 pb-3 border-b border-border/60">
        <div className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]" />
        <div className="w-2.5 h-2.5 rounded-full bg-[#febc2e]" />
        <div className="w-2.5 h-2.5 rounded-full bg-[#28c840]" />
        <div className="flex-1 text-center text-[10px] text-ivory/40 tracking-widest">arena.py</div>
      </div>
      <pre className="text-ivory/90 leading-[1.7] text-[13px] whitespace-pre-wrap">
<span className="text-ivory/40"># Drop into any OpenAI SDK</span>{'\n'}
<span className="text-bronze">from</span> openai <span className="text-bronze">import</span> OpenAI{'\n'}
{'\n'}
client = OpenAI({'\n'}
{'    '}api_key=<span className="text-gold">&quot;ach_…&quot;</span>,{'\n'}
{'    '}base_url=<span className="text-gold">&quot;{appUrl}/v1&quot;</span>,{'\n'}
){'\n'}
{'\n'}
resp = client.chat.completions.create({'\n'}
{'    '}model=<span className="text-gold">&quot;achilles&quot;</span>,{'\n'}
{'    '}messages=[{`{`}<span className="text-bronze">&quot;role&quot;</span>: <span className="text-gold">&quot;user&quot;</span>,{'\n'}
{'                '}<span className="text-bronze">&quot;content&quot;</span>: <span className="text-gold">&quot;Prove √2 irrational&quot;</span>{`}`}],{'\n'}
){'\n'}
{'\n'}
<span className="text-accent">→ Geometers&apos; Hall · convened</span>{'\n'}
<span className="text-accent">→ Tribunal ranks · The Voice sings</span>{'\n'}
<span className="text-success">▸ streaming…</span>
      </pre>
    </div>
  )
}

function CouncilDiagram() {
  // The five archetypes a typical max-mode council convenes. Names are
  // pseudonyms — the actual roster mixes 15 free open models from 9 labs.
  const members = [
    { tag: 'Oracle',   sub: 'deep reasoner',  glyph: '☉' },
    { tag: 'Pythia',   sub: 'mystic creative', glyph: '✺' },
    { tag: 'Vulcan',   sub: 'master smith',    glyph: '⚒' },
    { tag: 'Zeus',     sub: 'sovereign',       glyph: '⚡' },
    { tag: 'Demeter',  sub: 'eloquent voice',  glyph: '✦' },
  ]
  return (
    <div className="relative">
      <div className="grid lg:grid-cols-[1fr_auto_1fr] gap-6 items-center">
        {/* Left: members */}
        <div className="space-y-2">
          <div className="eyebrow mb-3">five champions answer in parallel</div>
          {members.map((m, i) => (
            <div
              key={m.tag}
              className="card py-3 px-4 flex items-center gap-3"
              style={{ animationDelay: `${i * 0.1}s` }}
            >
              <div className="w-9 h-9 flex items-center justify-center rounded-md border border-bronze/40 bg-bronze/5 font-display text-lg text-gold">{m.glyph}</div>
              <div className="flex-1">
                <div className="font-display text-base text-ivory">{m.tag}</div>
                <div className="font-mono text-[10px] text-ivory/40 uppercase tracking-wider">{m.sub}</div>
              </div>
              <div className="text-success text-xs font-mono">✓ answered</div>
            </div>
          ))}
        </div>

        {/* Middle: arrows + judge */}
        <div className="flex flex-col items-center gap-3 px-4">
          <div className="hidden lg:block w-px h-12 bg-gradient-to-b from-transparent via-bronze to-transparent" />
          <div className="card card-glow text-center px-5 py-4 min-w-[200px]">
            <div className="eyebrow mb-1.5">the judge</div>
            <div className="font-display text-3xl text-gold">⚖</div>
            <div className="font-display text-lg text-ivory mt-1">Themis</div>
            <div className="font-mono text-[10px] text-ivory/40 mt-0.5">ranks 1 → 5</div>
          </div>
          <div className="hidden lg:block w-px h-12 bg-gradient-to-b from-transparent via-bronze to-transparent" />
          <div className="card text-center px-5 py-4 min-w-[200px]">
            <div className="eyebrow mb-1.5">the voice</div>
            <div className="font-display text-3xl text-accent">𝕊</div>
            <div className="font-display text-lg text-ivory mt-1">Achilles</div>
            <div className="font-mono text-[10px] text-ivory/40 mt-0.5">merges top 3 · streams</div>
          </div>
        </div>

        {/* Right: final answer */}
        <div>
          <div className="eyebrow mb-3">one verdict, streamed</div>
          <div className="card font-mono text-sm leading-relaxed text-ivory/85 min-h-[280px]">
            <div className="text-ivory/40 mb-2"># the voice speaks</div>
            <span className="text-gold">Theorem.</span> √2 is irrational.{'\n'}
            <span className="text-ivory/40">Proof by contradiction:</span>{' '}
            assume √2 = p/q in lowest terms. Then 2q² = p², so p² is even, hence p is even.
            Let p = 2k. Then 2q² = 4k², so q² = 2k², meaning q is even too — contradicting
            &quot;lowest terms.&quot; ∎ <span className="caret"></span>
          </div>
        </div>
      </div>
    </div>
  )
}

function DepthCard({
  tier, latency, desc, members, recommended,
}: { tier: string; latency: string; desc: string; members: string; recommended?: boolean }) {
  return (
    <div className={`card ${recommended ? 'card-glow' : ''} relative`}>
      {recommended && (
        <div className="absolute -top-3 left-5 px-2.5 py-0.5 text-[10px] font-mono tracking-widest uppercase rounded-full bg-accent text-bg">
          default
        </div>
      )}
      <div className="flex items-baseline justify-between">
        <div className="font-display text-3xl text-ivory">{tier}</div>
        <div className="font-mono text-xs text-gold">{latency}</div>
      </div>
      <div className="mt-3 text-sm text-ivory/70 leading-relaxed">{desc}</div>
      <div className="mt-4 pt-4 border-t border-border/60 flex items-center justify-between">
        <span className="font-mono text-[10px] text-ivory/40 uppercase tracking-widest">members</span>
        <span className="font-mono text-xs text-ivory/80">{members}</span>
      </div>
    </div>
  )
}

const WORKFLOWS = [
  { glyph: '✷', name: 'Skirmish',              team: 'Hermes · the swift' },
  { glyph: '✦', name: 'Council Chamber',       team: 'Achilles · Atlas · Themis' },
  { glyph: '⌬', name: 'Forge',                 team: 'Daedalus · Anvil' },
  { glyph: '⌖', name: 'Great Forge',           team: 'Vulcan · Hephaestus · Selene' },
  { glyph: '♆', name: 'Library of Alexandria', team: 'Zeus · Hyperion · Apollo' },
  { glyph: '☉', name: 'Oracle\'s Chamber',     team: 'Oracle · Pythia · Pallas' },
  { glyph: '∑', name: 'Geometers\' Hall',      team: 'Oracle · Solon · The Tribunal' },
  { glyph: '✺', name: 'Muses\' Atelier',       team: 'Demeter · Pythia · Selene' },
  { glyph: '⟆', name: 'Akashic Vault',         team: 'Apollo · Mnemosyne · Jason' },
  { glyph: '◉', name: 'Watchtower',            team: 'Apollo · Perseus · Argus Minor' },
  { glyph: '⇆', name: 'Tower of Babel',        team: 'Lao Zi · Solon · Demeter' },
  { glyph: '⌘', name: 'Armoury',               team: 'Helios · Hermes Maxima · Vulcan' },
]
