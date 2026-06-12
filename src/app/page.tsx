import Link from 'next/link'
import { getUserOrNull } from '@/lib/auth'
import { getBaseUrl } from '@/lib/url'
import ChampionRoster from './_components/ChampionRoster'
import StarField from './_components/StarField'

export default async function Home() {
  const user = await getUserOrNull()
  const appUrl = getBaseUrl()

  return (
    <main className="min-h-screen flex flex-col relative overflow-hidden" style={{ background: '#07060a' }}>

      {/* ─── Nav ────────────────────────────────────────── */}
      <nav className="sticky top-0 z-30 nav-glass">
        {/* Ember top line */}
        <div
          className="h-px w-full"
          style={{
            background:
              'linear-gradient(90deg, transparent 5%, rgba(255,107,53,0.55) 35%, rgba(240,200,125,0.4) 65%, transparent 95%)',
          }}
        />
        <div className="max-w-6xl mx-auto px-6 py-3.5 flex items-center justify-between">
          <BrandMark />
          <div className="flex items-center gap-2">
            {user ? (
              <Link href="/dashboard" className="btn btn-primary">Dashboard →</Link>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost text-sm">Sign in</Link>
                <Link href="/login?ref=" className="btn btn-primary">Start free →</Link>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* ─── Hero ────────────────────────────────────────── */}
      <section className="relative flex items-center min-h-[94vh]">
        {/* Live constellation background */}
        <div className="absolute inset-0 overflow-hidden">
          <StarField count={120} />
        </div>

        {/* Subtle grid */}
        <div className="absolute inset-0 grid-bg pointer-events-none" style={{ opacity: 0.45 }} />

        {/* Layered radial glows */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 65% 52% at 50% 0%, rgba(255,107,53,0.16), transparent 58%),' +
              'radial-gradient(ellipse 40% 45% at 15% 50%, rgba(200,118,61,0.06), transparent 55%),' +
              'radial-gradient(ellipse 35% 40% at 88% 55%, rgba(100,55,160,0.06), transparent 50%)',
          }}
        />

        {/* Floating decorative glyphs */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden select-none" aria-hidden>
          {[
            { g: '⚔', left: '7%',  top: '18%', dur: '7s',   delay: '0s'   },
            { g: '⚖', left: '89%', top: '14%', dur: '9s',   delay: '2.2s' },
            { g: '⚒', left: '4%',  top: '68%', dur: '8s',   delay: '4.5s' },
            { g: '☉', left: '93%', top: '62%', dur: '10s',  delay: '1.3s' },
            { g: '✺', left: '48%', top: '87%', dur: '6.5s', delay: '3s'   },
            { g: '♆', left: '18%', top: '80%', dur: '11s',  delay: '5.5s' },
          ].map(({ g, left, top, dur, delay }) => (
            <div
              key={g}
              className="absolute font-display text-5xl animate-float"
              style={{ left, top, animationDuration: dur, animationDelay: delay, opacity: 0.03 }}
            >
              {g}
            </div>
          ))}
        </div>

        {/* Content */}
        <div className="relative z-10 w-full max-w-6xl mx-auto px-6 pt-16 pb-24">
          <div className="grid lg:grid-cols-11 gap-12 items-center">

            {/* Left: Copy */}
            <div className="lg:col-span-6">
              {/* Live badge */}
              <div className="badge mb-8 animate-pulse-border">
                <span className="live-dot" />
                <span>15 Champions · 12 Arenas · One Judge</span>
              </div>

              {/* Headline */}
              <h1 className="display text-[4.5rem] md:text-[5.5rem] lg:text-[6.2rem] leading-[0.91] tracking-tight">
                Many minds.<br />
                <span
                  className="text-gradient animate-gradient-shift"
                  style={{
                    backgroundImage:
                      'linear-gradient(140deg, #ff8c55 0%, #ff6b35 35%, #c8763d 65%, #f0c87d 100%)',
                  }}
                >
                  One answer.
                </span>
              </h1>

              <p className="mt-8 text-lg text-ivory/62 leading-[1.7] max-w-[490px]">
                A council of named champions —{' '}
                <span className="text-gold">Achilles, Oracle, Vulcan, Pythia, Zeus</span>{' '}
                and more — debate your prompt in parallel.{' '}
                <em className="text-ivory/80 not-italic">Themis</em> judges.{' '}
                <em className="text-ivory/80 not-italic">The Voice</em> sings the verdict.{' '}
                <span className="text-gold">One answer. Stronger than any single mind.</span>
              </p>

              <div className="mt-10 flex flex-wrap gap-3">
                <Link href="/login" className="btn btn-primary px-7 py-3 text-base">
                  Start free · $1 credit →
                </Link>
                <Link href="#how-it-works" className="btn btn-secondary px-7 py-3 text-base">
                  Watch the council
                </Link>
              </div>

              <div className="mt-10 flex items-center gap-6 font-mono text-xs text-ivory/32">
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-success inline-block" />
                  no Anthropic key
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-success inline-block" />
                  no OpenAI key
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-gold inline-block" />
                  crypto + UPI
                </span>
              </div>
            </div>

            {/* Right: Terminal */}
            <div className="lg:col-span-5">
              <HeroTerminal appUrl={appUrl} />
            </div>
          </div>
        </div>

        {/* Scroll whisper */}
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 animate-float-slow pointer-events-none">
          <div className="w-px h-10 bg-gradient-to-b from-transparent via-bronze/40 to-transparent" />
          <span className="font-mono text-[9px] text-ivory/20 tracking-[0.28em] uppercase">scroll</span>
        </div>
      </section>

      {/* ─── Stats strip ─────────────────────────────────── */}
      <div
        className="border-y border-white/[0.05]"
        style={{ background: 'rgba(15,14,20,0.6)', backdropFilter: 'blur(12px)' }}
      >
        <div className="max-w-6xl mx-auto px-6 py-6 grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
          {[
            { n: '15', label: 'Champions' },
            { n: '12', label: 'Arenas'    },
            { n: '9',  label: 'AI Labs'   },
            { n: '3',  label: 'Depth modes' },
          ].map(({ n, label }) => (
            <div key={label}>
              <div className="display text-4xl text-gold">{n}</div>
              <div className="eyebrow mt-1.5">{label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Champion roster ─────────────────────────────── */}
      <section id="how-it-works" className="relative py-28 border-b border-white/[0.055]">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'radial-gradient(ellipse 55% 45% at 50% 100%, rgba(200,118,61,0.07), transparent)' }}
        />
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-14">
            <div className="eyebrow mb-3">the roster</div>
            <h2 className="display text-5xl md:text-6xl">
              Seventeen champions.{' '}
              <span className="italic text-gold">One squad.</span>
            </h2>
            <p className="mt-4 text-ivory/52 max-w-xl mx-auto text-base leading-relaxed">
              Each champion specialises. Hover any portrait — their archetype crew lights up.
              The router picks the right ones in 0.3 s.
            </p>
          </div>

          <ChampionRoster />

          <div className="mt-20 text-center">
            <details className="inline-block">
              <summary className="text-xs font-mono text-ivory/38 hover:text-gold cursor-pointer uppercase tracking-widest transition-colors duration-200">
                see the full pipeline →
              </summary>
              <div className="mt-10 text-left">
                <CouncilDiagram />
              </div>
            </details>
          </div>
        </div>
      </section>

      {/* ─── 12 Arenas ───────────────────────────────────── */}
      <section className="relative py-28 border-b border-white/[0.055]">
        <div className="max-w-6xl mx-auto px-6">
          <div className="mb-14">
            <div className="eyebrow mb-3">the twelve arenas</div>
            <h2 className="display text-5xl md:text-6xl">
              Different battles.{' '}
              <span className="italic text-gold">Different champions.</span>
            </h2>
            <p className="mt-4 text-ivory/48 max-w-xl text-base leading-relaxed">
              Every prompt is read by a swift Herald, then dispatched to the arena best suited to win.
              No two arenas convene the same champions.
            </p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            {WORKFLOWS.map((w) => (
              <div key={w.name} className="card card-hover group">
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center text-2xl border border-border/70 bg-bg/50 group-hover:border-bronze/40 group-hover:bg-bronze/5 transition-all duration-250">
                    {w.glyph}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-ivory font-semibold tracking-tight group-hover:text-gold transition-colors duration-200">
                      {w.name}
                    </div>
                    <div className="mt-1 text-xs text-ivory/42 font-mono leading-relaxed">{w.team}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Depth modes ─────────────────────────────────── */}
      <section className="relative py-28 border-b border-white/[0.055]">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'radial-gradient(ellipse 55% 65% at 50% 50%, rgba(255,107,53,0.045), transparent)' }}
        />
        <div className="max-w-6xl mx-auto px-6">
          <div className="mb-14">
            <div className="eyebrow mb-3">depth modes</div>
            <h2 className="display text-5xl md:text-6xl">
              You decide how{' '}
              <span className="italic text-gold">hard</span> we think.
            </h2>
          </div>
          <div className="grid md:grid-cols-3 gap-5">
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

      {/* ─── Steps ───────────────────────────────────────── */}
      <section className="relative py-28 border-b border-white/[0.055]">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-14">
            <div className="eyebrow mb-3">get started</div>
            <h2 className="display text-5xl md:text-6xl">Three steps to the arena.</h2>
          </div>
          <div className="grid md:grid-cols-3 gap-6 relative">
            {/* Connecting line (desktop) */}
            <div className="hidden md:block absolute top-11 left-[18%] right-[18%] h-px bg-gradient-to-r from-transparent via-bronze/28 to-transparent pointer-events-none" />

            {[
              { n: '01', t: 'Forge an account',  b: 'Email OTP. No password. $1 on signup.' },
              { n: '02', t: 'Mint a key',         b: 'Drop into any OpenAI or Anthropic SDK. base_url = ours, model = achilles.' },
              { n: '03', t: 'Top up',             b: 'Bitcoin, USDT, SOL, TRX, BNB — or UPI for India.' },
            ].map(({ n, t, b }) => (
              <div key={n} className="card relative overflow-hidden">
                <div
                  className="absolute top-0 right-0 font-display text-[7.5rem] text-white/[0.025] leading-none select-none pointer-events-none"
                  style={{ transform: 'translate(12px,-14px)' }}
                >
                  {n}
                </div>
                <div className="relative">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center border border-bronze/30 bg-bronze/5 font-mono text-sm font-bold text-gold mb-5 shadow-[0_0_12px_-4px_rgba(200,118,61,0.3)]">
                    {n}
                  </div>
                  <div className="text-ivory font-semibold text-base">{t}</div>
                  <div className="mt-2 text-sm text-ivory/48 leading-relaxed">{b}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── CTA ─────────────────────────────────────────── */}
      <section className="relative py-28">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'radial-gradient(ellipse 65% 80% at 50% 50%, rgba(200,118,61,0.09), transparent 70%)' }}
        />
        <div className="max-w-3xl mx-auto px-6 text-center relative">
          <h2 className="display text-5xl md:text-6xl lg:text-7xl mb-6">
            Ready to enter{' '}
            <span className="italic text-gold">the arena?</span>
          </h2>
          <p className="text-ivory/52 text-lg mb-10 max-w-xl mx-auto leading-relaxed">
            No API keys from other providers. No setup headaches. Sign up, get $1 free, and start querying the council in minutes.
          </p>
          <div className="flex items-center justify-center gap-4 flex-wrap">
            <Link href="/login" className="btn btn-primary px-8 py-3.5 text-base">
              Start free · $1 credit →
            </Link>
            <Link href="/docs" className="btn btn-secondary px-8 py-3.5 text-base">
              Read the docs
            </Link>
          </div>
        </div>
      </section>

      {/* ─── Footer ──────────────────────────────────────── */}
      <footer className="relative border-t border-white/[0.055] py-10">
        <div className="max-w-6xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-sm font-bold">
              Α
            </div>
            <span className="text-sm text-ivory/35 font-mono">
              Achilles · council AI gateway · {new Date().getFullYear()}
            </span>
          </div>
          <div className="flex items-center gap-5 font-mono text-xs text-ivory/32">
            <Link href="/plans" className="hover:text-gold transition-colors">plans</Link>
            <Link href="/docs" className="hover:text-gold transition-colors">docs</Link>
            <Link href="/login" className="hover:text-gold transition-colors">login</Link>
            <Link href="/dashboard/contact" className="hover:text-gold transition-colors">contact</Link>
          </div>
        </div>
      </footer>
    </main>
  )
}

/* ──────────────────── inline components ──────────────────── */

function BrandMark() {
  return (
    <Link href="/" className="group flex items-center gap-2.5">
      <div className="relative w-8 h-8 rounded-lg bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-xl font-bold shadow-glow group-hover:shadow-[0_0_0_2px_rgba(255,107,53,0.45),0_8px_28px_rgba(255,107,53,0.28)] transition-all duration-300">
        Α
      </div>
      <div>
        <div className="text-ivory font-semibold tracking-tight leading-none text-sm">Achilles</div>
        <div className="text-[9px] text-ivory/32 font-mono tracking-[0.22em] leading-none mt-0.5 uppercase">
          Council · AI
        </div>
      </div>
    </Link>
  )
}

function HeroTerminal({ appUrl }: { appUrl: string }) {
  return (
    <div className="card card-glow font-mono text-sm overflow-hidden relative">
      {/* Chrome bar */}
      <div className="flex items-center gap-1.5 -mt-1 -mx-1 mb-4 pb-3.5 border-b border-white/[0.06]">
        <div className="w-3 h-3 rounded-full bg-[#ff5f57] shadow-[0_0_7px_rgba(255,95,87,0.55)]" />
        <div className="w-3 h-3 rounded-full bg-[#febc2e] shadow-[0_0_7px_rgba(254,188,46,0.45)]" />
        <div className="w-3 h-3 rounded-full bg-[#28c840] shadow-[0_0_7px_rgba(40,200,64,0.45)]" />
        <div className="flex-1 text-center text-[10px] text-ivory/28 tracking-widest">arena.py</div>
      </div>

      {/* Code body */}
      <pre className="text-ivory/88 leading-[1.78] text-[13px] whitespace-pre-wrap">
<span className="text-ivory/32"># Drop into any OpenAI SDK</span>{'\n'}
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

      {/* Bottom glow */}
      <div
        className="absolute inset-x-0 bottom-0 h-14 pointer-events-none"
        style={{ background: 'linear-gradient(to top, rgba(255,107,53,0.07), transparent)' }}
      />
    </div>
  )
}

function CouncilDiagram() {
  const members = [
    { tag: 'Oracle',  sub: 'deep reasoner',   glyph: '☉' },
    { tag: 'Pythia',  sub: 'mystic creative',  glyph: '✺' },
    { tag: 'Vulcan',  sub: 'master smith',     glyph: '⚒' },
    { tag: 'Zeus',    sub: 'sovereign',        glyph: '⚡' },
    { tag: 'Demeter', sub: 'eloquent voice',   glyph: '✦' },
  ]
  return (
    <div className="grid lg:grid-cols-[1fr_auto_1fr] gap-8 items-center">
      <div className="space-y-2">
        <div className="eyebrow mb-4">five champions answer in parallel</div>
        {members.map((m) => (
          <div key={m.tag} className="card py-3.5 px-4 flex items-center gap-3 card-hover">
            <div className="w-9 h-9 flex items-center justify-center rounded-xl border border-bronze/32 bg-bronze/5 font-display text-xl text-gold shrink-0">
              {m.glyph}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-display text-base text-ivory">{m.tag}</div>
              <div className="font-mono text-[10px] text-ivory/38 uppercase tracking-wider">{m.sub}</div>
            </div>
            <div className="text-success text-xs font-mono">✓</div>
          </div>
        ))}
      </div>

      <div className="flex flex-col items-center gap-4 px-6">
        <div className="hidden lg:block w-px h-14 bg-gradient-to-b from-transparent via-bronze/38 to-transparent" />
        <div className="card card-glow text-center px-6 py-5 min-w-[185px]">
          <div className="eyebrow mb-2">the judge</div>
          <div className="font-display text-4xl text-gold">⚖</div>
          <div className="font-display text-xl text-ivory mt-2">Themis</div>
          <div className="font-mono text-[10px] text-ivory/38 mt-1">ranks 1 → 5</div>
        </div>
        <div className="hidden lg:block w-px h-14 bg-gradient-to-b from-transparent via-bronze/38 to-transparent" />
        <div className="card text-center px-6 py-5 min-w-[185px]">
          <div className="eyebrow mb-2">the voice</div>
          <div className="font-display text-4xl text-accent">𝕊</div>
          <div className="font-display text-xl text-ivory mt-2">Achilles</div>
          <div className="font-mono text-[10px] text-ivory/38 mt-1">merges top 3 · streams</div>
        </div>
      </div>

      <div>
        <div className="eyebrow mb-4">one verdict, streamed</div>
        <div className="card font-mono text-sm leading-relaxed text-ivory/78 min-h-[300px]">
          <div className="text-ivory/32 mb-3"># the voice speaks</div>
          <span className="text-gold">Theorem.</span> √2 is irrational.{'\n'}
          <span className="text-ivory/40">Proof by contradiction:</span>{' '}
          assume √2 = p/q in lowest terms. Then 2q² = p², so p² is even, hence p is even.
          Let p = 2k. Then 2q² = 4k², so q² = 2k², meaning q is even too — contradicting
          &quot;lowest terms.&quot; ∎ <span className="caret"></span>
        </div>
      </div>
    </div>
  )
}

function DepthCard({
  tier, latency, desc, members, recommended,
}: { tier: string; latency: string; desc: string; members: string; recommended?: boolean }) {
  return (
    <div
      className={`card relative overflow-hidden transition-all duration-250 hover:-translate-y-1.5 ${
        recommended
          ? 'card-glow'
          : 'hover:border-bronze/28 hover:shadow-[0_12px_35px_-8px_rgba(200,118,61,0.18)]'
      }`}
    >
      {recommended && (
        <>
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/55 to-transparent" />
          <div
            className="absolute -top-3.5 left-5 px-3 py-0.5 text-[10px] font-mono tracking-widest uppercase rounded-full"
            style={{
              background: 'rgba(255,107,53,0.12)',
              border: '1px solid rgba(255,107,53,0.38)',
              color: '#ff8c5b',
            }}
          >
            default
          </div>
        </>
      )}
      <div className="flex items-baseline justify-between mb-1">
        <div className="font-display text-4xl text-ivory capitalize">{tier}</div>
        <div className="font-mono text-sm text-gold">{latency}</div>
      </div>
      <div className="mt-4 text-sm text-ivory/62 leading-relaxed">{desc}</div>
      <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center justify-between">
        <span className="font-mono text-[10px] text-ivory/32 uppercase tracking-widest">voices</span>
        <span className="font-mono text-xs text-ivory/72">{members}</span>
      </div>
    </div>
  )
}

const WORKFLOWS = [
  { glyph: '✷', name: 'Skirmish',              team: 'Hermes · the swift' },
  { glyph: '✦', name: 'Council Chamber',        team: 'Achilles · Atlas · Themis' },
  { glyph: '⌬', name: 'Forge',                  team: 'Daedalus · Anvil' },
  { glyph: '⌖', name: 'Great Forge',            team: 'Vulcan · Hephaestus · Selene' },
  { glyph: '♆', name: 'Library of Alexandria',  team: 'Zeus · Hyperion · Apollo' },
  { glyph: '☉', name: "Oracle's Chamber",       team: 'Oracle · Pythia · Pallas' },
  { glyph: '∑', name: "Geometers' Hall",        team: 'Oracle · Solon · The Tribunal' },
  { glyph: '✺', name: "Muses' Atelier",         team: 'Demeter · Pythia · Selene' },
  { glyph: '⟆', name: 'Akashic Vault',          team: 'Apollo · Mnemosyne · Jason' },
  { glyph: '◉', name: 'Watchtower',             team: 'Apollo · Perseus · Argus Minor' },
  { glyph: '⇆', name: 'Tower of Babel',         team: 'Lao Zi · Solon · Demeter' },
  { glyph: '⌘', name: 'Armoury',                team: 'Helios · Hermes Maxima · Vulcan' },
]
