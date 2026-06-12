'use client'

import { useState } from 'react'
import CodeBlock from '@/app/_components/CodeBlock'

type KeyRow = {
  id: number
  prefix: string
  label: string | null
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

export default function KeysClient({
  initialKeys, appUrl, telegramVerified, telegramRequired,
}: {
  initialKeys: KeyRow[]
  appUrl: string
  telegramVerified: boolean
  telegramRequired: boolean
}) {
  const [keys, setKeys] = useState<KeyRow[]>(initialKeys)
  const [label, setLabel] = useState('')
  const [creating, setCreating] = useState(false)
  const [newKey, setNewKey] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null)
  const [verifyBusy, setVerifyBusy] = useState(false)

  const canMint = !telegramRequired || telegramVerified

  async function startVerify() {
    setVerifyBusy(true); setErr(null)
    try {
      const r = await fetch('/api/auth/telegram/start', { method: 'POST' })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setVerifyUrl(j.url)
    } catch (e: any) { setErr(e.message) } finally { setVerifyBusy(false) }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setCreating(true); setErr(null); setNewKey(null)
    try {
      const r = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error?.message ?? 'Failed')
      setNewKey(j.plain)
      setKeys([{ id: j.id, prefix: j.prefix, label: j.label, createdAt: j.createdAt, lastUsedAt: null, revokedAt: null }, ...keys])
      setLabel('')
    } catch (e: any) { setErr(e.message) } finally { setCreating(false) }
  }

  async function revoke(id: number) {
    if (!confirm('Revoke this key? Apps using it will start receiving 401 immediately.')) return
    const r = await fetch(`/api/keys/${id}`, { method: 'DELETE' })
    if (r.ok) {
      setKeys(keys.map((k) => k.id === id ? { ...k, revokedAt: new Date().toISOString() } : k))
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">API Keys</h1>

      {canMint ? (
        <div className="card">
          <h2 className="font-semibold">Create new key</h2>
          <form onSubmit={create} className="mt-3 flex gap-2">
            <input
              className="input flex-1" placeholder="Label (optional) — e.g. 'production'"
              value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64} />
            <button disabled={creating} className="btn btn-primary">{creating ? 'Creating…' : 'Create'}</button>
          </form>
          {err && <p className="mt-3 text-sm text-danger">{err}</p>}

          {newKey && (
            <div className="mt-4 p-4 bg-zinc-900 rounded border border-success/40">
              <div className="text-success font-semibold mb-2">Save this key now — you won&apos;t see it again.</div>
              <code className="block font-mono text-sm break-all p-3 bg-black rounded">{newKey}</code>
              <button
                className="btn btn-secondary mt-3 text-sm"
                onClick={() => navigator.clipboard.writeText(newKey)}>
                Copy
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="card border-bronze/40">
          <div className="flex items-start gap-4">
            <div className="text-3xl">📡</div>
            <div className="flex-1">
              <h2 className="font-semibold text-ivory">Verify Telegram to unlock API keys</h2>
              <p className="mt-1.5 text-sm text-ivory/65 leading-relaxed">
                We use Telegram for two things: delivering your password-reset link if you ever lose
                access, and pinging you when your balance gets low. One-time setup — takes 15 seconds.
              </p>
              {!verifyUrl ? (
                <button
                  onClick={startVerify}
                  disabled={verifyBusy}
                  className="btn btn-primary mt-4">
                  {verifyBusy ? 'Preparing…' : 'Get verification link'}
                </button>
              ) : (
                <div className="mt-4 space-y-3">
                  <a href={verifyUrl} target="_blank" rel="noreferrer"
                     className="btn btn-primary inline-flex items-center gap-2">
                    Open Telegram → tap Start
                  </a>
                  <p className="text-xs text-ivory/50 leading-relaxed">
                    1. Click the button above (Telegram opens)<br />
                    2. Tap <span className="kbd">Start</span> in the bot chat<br />
                    3. You&apos;ll get a ✓ confirmation, then refresh this page
                  </p>
                  <button
                    onClick={() => location.reload()}
                    className="btn btn-ghost text-xs">
                    ↻ I tapped Start · refresh
                  </button>
                </div>
              )}
              {err && <p className="mt-3 text-sm text-danger">{err}</p>}
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <h2 className="font-semibold">How to use it — OpenAI SDK</h2>
        <p className="text-sm text-zinc-400 mt-1">
          Drop-in. Point any OpenAI client at <code className="text-accent">{appUrl}/v1</code>{' '}
          and use model <code className="text-accent">achilles</code>.
        </p>
        <div className="mt-3">
          <CodeBlock lang="python">{`from openai import OpenAI

client = OpenAI(
    api_key="YOUR_ACH_KEY",
    base_url="${appUrl}/v1",
)

resp = client.chat.completions.create(
    model="achilles",            # router picks workflow + mode
    # model="achilles-fast",     # force fast (1 model, ~1-2s)
    # model="achilles-max",      # force max (5 models + judge + synth)
    # model="achilles:deep_reasoning:max",
    messages=[{"role": "user", "content": "Hi"}],
)
print(resp.choices[0].message.content)
# Add ?debug=1 to the URL to see which arena + champions answered`}</CodeBlock>
        </div>
        <p className="text-xs text-zinc-500 mt-2">
          Workflows: <span className="font-mono">trivial · chat · short_code · big_code · research ·
          deep_reasoning · math · creative · long_context · vision · translation · tool_call</span>
        </p>
      </div>

      <div className="card">
        <h2 className="font-semibold">How to use it — Anthropic SDK / Claude CLI</h2>
        <p className="text-sm text-zinc-400 mt-1">
          Anthropic-compatible too. Point the Claude Python SDK or Claude CLI at{' '}
          <code className="text-accent">{appUrl}</code>.
        </p>
        <div className="mt-3">
          <CodeBlock lang="python">{`from anthropic import Anthropic

client = Anthropic(
    api_key="YOUR_ACH_KEY",
    base_url="${appUrl}",
)

msg = client.messages.create(
    model="achilles",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hi"}],
)
print(msg.content[0].text)`}</CodeBlock>
        </div>
        <p className="text-xs text-zinc-500 mt-2">
          Claude CLI: <code className="kbd">ANTHROPIC_BASE_URL={appUrl} ANTHROPIC_API_KEY=YOUR_ACH_KEY claude</code>
          {' '}— see <a href="/docs" className="text-accent hover:text-gold">/docs</a> for the full setup.
        </p>
      </div>

      <div className="card">
        <h2 className="font-semibold mb-3">Node / TypeScript</h2>
        <CodeBlock lang="ts">{`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'YOUR_ACH_KEY',
  baseURL: '${appUrl}/v1',
})

const resp = await client.chat.completions.create({
  model: 'achilles',
  messages: [{ role: 'user', content: 'Hi' }],
})
console.log(resp.choices[0].message.content)`}</CodeBlock>
      </div>

      <div className="card">
        <h2 className="font-semibold mb-3">Your keys</h2>
        {keys.length === 0 ? (
          <p className="text-sm text-zinc-500">No keys yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-zinc-500 border-b border-border">
              <tr><th className="text-left py-2">Key</th><th className="text-left">Label</th><th className="text-left">Created</th><th className="text-left">Last used</th><th /></tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="border-b border-border/40">
                  <td className="font-mono py-2">{k.prefix}</td>
                  <td>{k.label ?? '—'}</td>
                  <td className="text-zinc-400">{new Date(k.createdAt).toLocaleDateString()}</td>
                  <td className="text-zinc-400">{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : '—'}</td>
                  <td className="text-right">
                    {k.revokedAt
                      ? <span className="text-danger text-xs">revoked</span>
                      : <button onClick={() => revoke(k.id)} className="text-danger text-xs hover:underline">Revoke</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
