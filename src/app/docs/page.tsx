import Link from 'next/link'
import { getBaseUrl } from '@/lib/url'
import CodeBlock from '@/app/_components/CodeBlock'

export const metadata = {
  title: 'Docs — Achilles',
  description: 'How to use Achilles from Claude CLI, Anthropic SDK, OpenAI SDK, curl, and more.',
}

export default function DocsPage() {
  const appUrl = getBaseUrl()

  return (
    <main className="min-h-screen relative">
      <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
      <div
        className="absolute inset-x-0 top-0 h-[400px] pointer-events-none"
        style={{ background: 'radial-gradient(ellipse 800px 400px at 50% 0%, rgba(255,107,53,0.15), transparent 60%)' }}
        aria-hidden
      />

      <nav className="sticky top-0 z-20 border-b border-border/60 backdrop-blur-xl bg-bg/60">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="group flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-lg font-bold shadow-glow">Α</div>
            <div>
              <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
              <div className="text-[10px] text-ivory/40 font-mono tracking-[0.15em] leading-none mt-0.5">COUNCIL · AI</div>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/plans" className="btn btn-ghost">Plans</Link>
            <Link href="/dashboard/keys" className="btn btn-primary">Mint key</Link>
          </div>
        </div>
      </nav>

      <section className="relative max-w-7xl mx-auto px-6 pt-16 pb-12">
        <div className="max-w-4xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-bronze/30 bg-bronze/5 mb-6">
            <span className="live-dot" />
            <span className="text-[10px] uppercase tracking-[0.18em] text-gold font-mono">docs · v1</span>
          </div>
          <h1 className="display text-6xl md:text-7xl">
            Plug in. <span className="italic text-gold">Out-perform.</span>
          </h1>
          <p className="mt-5 text-ivory/65 text-lg leading-relaxed max-w-3xl">
            Achilles speaks both OpenAI&apos;s and Anthropic&apos;s wire formats. Point any existing
            client at it and the council answers — no SDK change, no per-tool integration work.
          </p>
          <div className="mt-7 flex flex-wrap gap-2 text-[11px] font-mono text-ivory/55">
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">OpenAI SDK</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">Anthropic SDK</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">Claude CLI</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">Aider</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">Continue.dev</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">LiteLLM</span>
            <span className="px-2.5 py-1 rounded-md border border-border/60 bg-bg/40">curl</span>
          </div>
        </div>
      </section>

      <section className="relative max-w-7xl mx-auto px-6 pb-24 grid lg:grid-cols-[200px_1fr] gap-10">
        {/* Sticky TOC sidebar (desktop only) */}
        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <Toc />
          </div>
        </aside>

        <div className="space-y-14 min-w-0 max-w-3xl">
        {/* Mobile inline TOC */}
        <div className="lg:hidden">
          <Toc />
        </div>
        <Section id="quickstart" title="1 · Quickstart">
          <Body>
            <ol className="list-decimal pl-5 space-y-2">
              <li><Link href="/login" className="text-gold hover:underline">Sign up</Link> — $1 free credit</li>
              <li><Link href="/dashboard/keys" className="text-gold hover:underline">Mint a key</Link> at <code className="kbd">/dashboard/keys</code>. Looks like <code className="kbd">ach_e7c4a2…</code></li>
              <li>Drop it into any of the snippets below. Done.</li>
            </ol>
          </Body>
        </Section>

        <Section id="endpoints" title="2 · The two endpoints">
          <Body>
            <p>Achilles exposes both major wire formats:</p>
            <div className="mt-4 grid sm:grid-cols-2 gap-3">
              <div className="card">
                <div className="eyebrow mb-2">OpenAI format</div>
                <div className="font-mono text-[12px] text-gold break-all">{appUrl}/v1/chat/completions</div>
                <div className="mt-3 text-xs text-ivory/55 leading-relaxed">
                  <div className="text-ivory/75">Use with</div>
                  OpenAI SDK · Aider · Continue · OpenHands · LiteLLM
                </div>
                <div className="mt-3 text-xs">
                  <div className="text-ivory/40 text-[10px] uppercase tracking-widest font-mono mb-1">auth</div>
                  <code className="kbd">Authorization: Bearer ach_…</code>
                </div>
              </div>
              <div className="card">
                <div className="eyebrow mb-2">Anthropic format</div>
                <div className="font-mono text-[12px] text-gold break-all">{appUrl}/v1/messages</div>
                <div className="mt-3 text-xs text-ivory/55 leading-relaxed">
                  <div className="text-ivory/75">Use with</div>
                  Anthropic SDK · Claude CLI · Claude Code
                </div>
                <div className="mt-3 text-xs">
                  <div className="text-ivory/40 text-[10px] uppercase tracking-widest font-mono mb-1">auth</div>
                  <code className="kbd">x-api-key: ach_…</code>
                </div>
              </div>
            </div>
          </Body>
        </Section>

        <Section id="claude-cli" title="3 · Claude CLI (Claude Code)" highlight>
          <Body>
            <p>
              Claude CLI reads <code className="kbd">ANTHROPIC_BASE_URL</code> and{' '}
              <code className="kbd">ANTHROPIC_API_KEY</code> at startup. Override both and it talks
              to Achilles instead of api.anthropic.com — every command, every workflow, transparent.
            </p>
            <Code lang="bash">{`# one-time, in your shell rc
export ANTHROPIC_BASE_URL=${appUrl}
export ANTHROPIC_API_KEY=ach_YOUR_KEY_HERE

# now Claude CLI uses the Achilles council
claude "explain the council in 3 sentences"

# force a specific arena + depth via the ANTHROPIC_MODEL env or --model
ANTHROPIC_MODEL=achilles:deep_reasoning:max claude "prove sqrt(2) is irrational"`}</Code>

            <p className="mt-4">
              Quick one-off without polluting your environment:
            </p>
            <Code lang="bash">{`ANTHROPIC_BASE_URL=${appUrl} \\
ANTHROPIC_API_KEY=ach_YOUR_KEY \\
claude "hi"`}</Code>
          </Body>
        </Section>

        <Section id="anthropic-sdk" title="4 · Anthropic Python SDK">
          <Body>
            <Code lang="python">{`from anthropic import Anthropic

client = Anthropic(
    api_key="ach_YOUR_KEY",
    base_url="${appUrl}",
)

msg = client.messages.create(
    model="achilles",            # router picks arena + depth
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hi"}],
)
print(msg.content[0].text)`}</Code>
          </Body>
        </Section>

        <Section id="openai-sdk" title="5 · OpenAI SDK (Python + Node)">
          <Body>
            <Code lang="python">{`from openai import OpenAI

client = OpenAI(
    api_key="ach_YOUR_KEY",
    base_url="${appUrl}/v1",
)

resp = client.chat.completions.create(
    model="achilles",
    messages=[{"role": "user", "content": "Hi"}],
)
print(resp.choices[0].message.content)
print(resp.achilles)  # only present when you opt in to debug; see below`}</Code>

            <Code lang="ts">{`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'ach_YOUR_KEY',
  baseURL: '${appUrl}/v1',
})

const resp = await client.chat.completions.create({
  model: 'achilles',
  messages: [{ role: 'user', content: 'Hi' }],
})
console.log(resp.choices[0].message.content)`}</Code>
          </Body>
        </Section>

        <Section id="other-tools" title="6 · Other tools (Aider, Continue, LiteLLM)">
          <Body>
            <p className="font-medium text-ivory mt-2">Aider</p>
            <Code lang="bash">{`export OPENAI_API_KEY=ach_YOUR_KEY
export OPENAI_API_BASE=${appUrl}/v1
aider --model openai/achilles`}</Code>

            <p className="font-medium text-ivory mt-4">Continue.dev (VS Code)</p>
            <Code lang="json">{`{
  "models": [{
    "title": "Achilles",
    "provider": "openai",
    "model": "achilles",
    "apiBase": "${appUrl}/v1",
    "apiKey": "ach_YOUR_KEY"
  }]
}`}</Code>

            <p className="font-medium text-ivory mt-4">LiteLLM</p>
            <Code lang="python">{`from litellm import completion

response = completion(
    model="openai/achilles",
    api_base="${appUrl}/v1",
    api_key="ach_YOUR_KEY",
    messages=[{"role": "user", "content": "Hi"}],
)`}</Code>
          </Body>
        </Section>

        <Section id="curl" title="7 · curl">
          <Body>
            <p>Anthropic-style:</p>
            <Code lang="bash">{`curl ${appUrl}/v1/messages \\
  -H "x-api-key: ach_YOUR_KEY" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "content-type: application/json" \\
  -d '{
    "model": "achilles",
    "max_tokens": 256,
    "messages": [{"role":"user","content":"Hi"}]
  }'`}</Code>

            <p className="mt-4">OpenAI-style:</p>
            <Code lang="bash">{`curl ${appUrl}/v1/chat/completions \\
  -H "Authorization: Bearer ach_YOUR_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "model": "achilles",
    "messages": [{"role":"user","content":"Hi"}]
  }'`}</Code>
          </Body>
        </Section>

        <Section id="models" title="8 · Model ids & arenas">
          <Body>
            <p>
              The router classifies your prompt into one of 12 arenas and picks a depth mode.
              You can override either via the model id:
            </p>
            <div className="mt-4 rounded-lg border border-border/60 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-bg/60 text-[10px] font-mono uppercase tracking-widest text-ivory/45">
                    <th className="text-left py-2.5 px-3 font-normal">Model id</th>
                    <th className="text-left py-2.5 px-3 font-normal">Behaviour</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs text-accent">achilles</td><td className="text-ivory/75 px-3">router picks arena + mode</td></tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs">achilles-fast</td><td className="text-ivory/75 px-3">router arena, fast mode (1 champion, ~1-2s)</td></tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs">achilles-balanced</td><td className="text-ivory/75 px-3">router arena, balanced (3 champions + judge)</td></tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs">achilles-max</td><td className="text-ivory/75 px-3">router arena, max (5 + judge + synth)</td></tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs">achilles:deep_reasoning:max</td><td className="text-ivory/75 px-3">force arena + mode explicitly</td></tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40"><td className="py-2.5 px-3 font-mono text-xs">claude-*</td><td className="text-ivory/75 px-3">accepted as alias — router decides</td></tr>
                </tbody>
              </table>
            </div>
            <div className="mt-4 p-3 rounded-md border border-bronze/30 bg-bronze/5">
              <div className="text-[10px] font-mono uppercase tracking-widest text-gold mb-1.5">the 12 arenas</div>
              <div className="font-mono text-[11px] text-ivory/70 leading-relaxed">
                trivial · chat · short_code · big_code · research · deep_reasoning · math · creative · long_context · vision · translation · tool_call
              </div>
            </div>
          </Body>
        </Section>

        <Section id="debug" title="9 · Routing debug (opt-in)">
          <Body>
            <p>
              By default the gateway returns a clean OpenAI / Anthropic response — no
              champion names, no internal routing fields. If you want to see which
              arena and which champions answered, opt in per request.
            </p>
            <p className="mt-3">Two ways to flip the flag:</p>
            <ul className="space-y-1 mt-1 text-sm">
              <li>• Append <code className="kbd">?debug=1</code> to the URL</li>
              <li>• Or send header <code className="kbd">x-achilles-debug: 1</code></li>
            </ul>
            <p className="mt-3">With the flag on, the OpenAI body grows an <code className="kbd">achilles</code> object. Champions are surfaced by codename + archetype, never by upstream model id:</p>
            <Code lang="json">{`{
  "id": "chatcmpl-...",
  "choices": [...],
  "usage": { "prompt_tokens": 36, "completion_tokens": 23, "total_tokens": 59 },
  "achilles": {
    "workflow": "research",
    "mode": "balanced",
    "judge": "Themis",
    "synthesizer": "The Voice",
    "members": [
      { "champion": "Atalanta", "archetype": "Speedster · 70b generalist", "ok": true, "latency_ms": 184, "tokens_out": 23 },
      { "champion": "Athena",   "archetype": "Reasoner · deep logic",     "ok": true, "latency_ms": 312, "tokens_out": 31 }
    ]
  }
}`}</Code>
            <p className="mt-3 text-xs text-ivory/55">
              The Anthropic <code className="kbd">/v1/messages</code> endpoint stays Anthropic-shape regardless of the flag.
              Upstream provider/model ids are never disclosed — only champion codenames and archetypes.
            </p>
          </Body>
        </Section>

        <Section id="rate-limits" title="10 · Rate limits">
          <Body>
            <p>
              Each tier has its own per-minute, per-day, and concurrent caps. Every response
              includes <code className="kbd">X-RateLimit-Limit</code>,
              <code className="kbd"> X-RateLimit-Remaining</code>, and
              <code className="kbd"> X-RateLimit-Reset</code> headers.
              On a 429 you&apos;ll also get <code className="kbd">Retry-After</code>.
            </p>
            <div className="mt-4 rounded-lg border border-border/60 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-bg/60 text-[10px] font-mono uppercase tracking-widest text-ivory/45">
                    <th className="text-left py-2.5 px-3 font-normal">Tier</th>
                    <th className="text-right py-2.5 px-3 font-normal">req/min</th>
                    <th className="text-right py-2.5 px-3 font-normal">req/day · key</th>
                    <th className="text-right py-2.5 px-3 font-normal">req/day · user</th>
                    <th className="text-right py-2.5 px-3 font-normal">long-ctx</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-border/40 hover:bg-panel2/40">
                    <td className="py-2.5 px-3 text-ivory/85">◇ Initiate</td>
                    <td className="text-right font-mono px-3">10</td>
                    <td className="text-right font-mono px-3">200</td>
                    <td className="text-right font-mono px-3">200</td>
                    <td className="text-right font-mono px-3 text-danger/70">locked</td>
                  </tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40">
                    <td className="py-2.5 px-3 text-ivory/85">◆ Champion</td>
                    <td className="text-right font-mono px-3">30</td>
                    <td className="text-right font-mono px-3">2,000</td>
                    <td className="text-right font-mono px-3">5,000</td>
                    <td className="text-right font-mono px-3">1/min</td>
                  </tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40">
                    <td className="py-2.5 px-3 text-ivory/85">✦ Hero</td>
                    <td className="text-right font-mono px-3">60</td>
                    <td className="text-right font-mono px-3">5,000</td>
                    <td className="text-right font-mono px-3">12,000</td>
                    <td className="text-right font-mono px-3">3/min</td>
                  </tr>
                  <tr className="border-t border-border/40 hover:bg-panel2/40">
                    <td className="py-2.5 px-3 text-gold">⚡ Demigod</td>
                    <td className="text-right font-mono px-3 text-gold">∞</td>
                    <td className="text-right font-mono px-3 text-gold">∞</td>
                    <td className="text-right font-mono px-3 text-gold">∞</td>
                    <td className="text-right font-mono px-3 text-gold">∞</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-ivory/55">
              429 body: <code className="kbd">{`{"error":{"type":"rate_limit_exceeded","retry_after_ms":5000,"limit":"30 req/min per key"}}`}</code>
            </p>
          </Body>
        </Section>

        <Section id="errors" title="11 · Errors">
          <Body>
            <ul className="space-y-2">
              <li><code className="kbd">402 plan_gated</code> — your tier doesn&apos;t include the arena or mode you asked for. <Link href="/plans" className="text-gold hover:underline">View plans</Link>.</li>
              <li><code className="kbd">402 billing_error</code> — out of credit. <Link href="/plans" className="text-gold hover:underline">Top up</Link>.</li>
              <li><code className="kbd">429 rate_limit_exceeded</code> — see <Link href="#rate-limits" className="text-gold hover:underline">rate limits</Link> for caps and headers.</li>
              <li><code className="kbd">503 overloaded_error</code> — Achilles is being configured by an admin. Try again shortly.</li>
            </ul>
          </Body>
        </Section>

        <div className="pt-6 border-t border-border/40 text-center">
          <div className="eyebrow mb-3">need a hand?</div>
          <p className="text-ivory/65 text-sm">
            Open a thread on <Link href="/dashboard/contact" className="text-gold hover:underline">Contact</Link> or DM
            the bot — we read everything.
          </p>
        </div>
        </div>
      </section>

      <footer className="relative border-t border-border/60 py-8 text-center text-xs text-ivory/40 font-mono">
        Achilles · council AI gateway · {new Date().getFullYear()}
      </footer>
    </main>
  )
}

function Toc() {
  const items: [string, string][] = [
    ['quickstart',    'Quickstart'],
    ['endpoints',     'The two endpoints'],
    ['claude-cli',    'Claude CLI'],
    ['anthropic-sdk', 'Anthropic SDK'],
    ['openai-sdk',    'OpenAI SDK'],
    ['other-tools',   'Aider · Continue · LiteLLM'],
    ['curl',          'curl'],
    ['models',        'Model ids & arenas'],
    ['debug',         'Routing debug'],
    ['rate-limits',   'Rate limits'],
    ['errors',        'Errors'],
  ]
  return (
    <nav>
      <div className="eyebrow mb-4">on this page</div>
      <ol className="space-y-1.5">
        {items.map(([id, label], i) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="group flex items-baseline gap-2 text-[13px] text-ivory/55 hover:text-gold transition"
            >
              <span className="font-mono text-[10px] text-ivory/30 group-hover:text-bronze tabular-nums">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="leading-snug">{label}</span>
            </a>
          </li>
        ))}
      </ol>
      <div className="mt-8 pt-6 border-t border-border/40 space-y-2">
        <Link href="/login" className="block text-xs font-mono text-bronze hover:text-gold transition">
          → start free
        </Link>
        <Link href="/plans" className="block text-xs font-mono text-ivory/45 hover:text-gold transition">
          → see plans
        </Link>
        <Link href="/dashboard/keys" className="block text-xs font-mono text-ivory/45 hover:text-gold transition">
          → mint a key
        </Link>
      </div>
    </nav>
  )
}

function Section({
  id, title, highlight, children,
}: { id: string; title: string; highlight?: boolean; children: React.ReactNode }) {
  // Pull leading "N · " off so we can style the number distinctly.
  const m = /^(\d+)\s+·\s+(.+)$/.exec(title)
  const num   = m ? m[1] : null
  const heading = m ? m[2] : title

  return (
    <section
      id={id}
      className={`scroll-mt-24 ${highlight ? 'card card-glow' : ''}`}
    >
      {!highlight && <div className="h-px bg-gradient-to-r from-border/60 via-bronze/30 to-transparent mb-6" />}
      <div className="flex items-baseline gap-4">
        {num && (
          <span className="font-display text-3xl text-bronze/60 tabular-nums">
            {num.padStart(2, '0')}
          </span>
        )}
        <h2 className="display text-3xl text-ivory">
          {heading}
        </h2>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  )
}

function Body({ children }: { children: React.ReactNode }) {
  return <div className="text-ivory/75 leading-relaxed space-y-3">{children}</div>
}

function Code({ children, lang }: { children: string; lang: string }) {
  return <CodeBlock lang={lang}>{children}</CodeBlock>
}
