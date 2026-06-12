# FreeModel-style AI gateway

A self-hosted, Anthropic-compatible API gateway wi th:


- **Email-OTP authentication** for users and admin (no passwords stored)
- **Anthropic `/v1/messages` proxy** that authenticates user `fm_oa_*` keys, forwards to `api.anthropic.com` with the operator's enterprise key, streams the response back, and deducts cost from the user's balance
- **NOWPayments crypto billing** (BTC / USDT / TRX / SOL / BNB) — IPN-signed callbacks
- **UPI manual billing** — user uploads payment screenshot, admin approves
- **Referral system** — both sides get $10 on signup
- **Admin dashboard** locked to a single email — OTP every login
- **Per-key rate limiting**, support inbox, usage logs

Built with Next.js 14 (App Router), Prisma, Tailwind. SQLite for local dev, Postgres for production.

---

## Quick start

```bash
# 1. Install
cd freemodel-clone
npm install   # or pnpm install / yarn

# 2. Set up env
cp .env.example .env
openssl rand -base64 48                          # → paste into SESSION_SECRET
# Set ANTHROPIC_API_KEY, RESEND_API_KEY (optional for dev),
#     NOWPAYMENTS_API_KEY, NOWPAYMENTS_IPN_SECRET
# Leave ADMIN_EMAIL=samcoper656@gmail.com as-is.

# 3. Create DB + admin user
npm run db:push
npm run db:seed

# 4. Run it
npm run dev
# → open http://localhost:3000
```

If `RESEND_API_KEY` is unset, OTP emails are printed to the dev server console
so you can log in without a real email provider.

---

## What lives where

```
src/
  app/
    page.tsx                  ← marketing landing
    login/                    ← user OTP login (request + verify)
    admin/                    ← admin pages — gated by AdminSession cookie
      login/                  ← admin OTP login
      page.tsx                ← overview metrics
      users/                  ← list, adjust balance, ban/unban
      payments/               ← review UPI proofs, see crypto invoices
      support/                ← contact-form inbox
    dashboard/                ← user pages — gated by UserSession cookie
      page.tsx                ← overview / balance / recent
      keys/                   ← create + revoke API keys
      billing/                ← crypto + UPI top-ups, history
      usage/                  ← per-call log
      referral/               ← share link / code
      contact/                ← contact form
    v1/messages/route.ts      ← Anthropic-compatible PROXY (the gateway)
    api/                      ← all JSON API routes
      auth/otp/...            ← user OTP
      admin/otp/...           ← admin OTP
      keys/                   ← user API key CRUD
      billing/crypto/...      ← NOWPayments invoice + webhook
      billing/upi/route.ts    ← UPI quote + submit-proof
      support/route.ts        ← contact-form intake
      admin/...               ← user adjust/ban, payment approve/reject, support resolve
  lib/
    db.ts             ← Prisma singleton
    env.ts            ← env-var loader + feature flags
    session.ts        ← iron-session helpers (user / admin)
    auth.ts           ← requireUser / requireAdmin
    crypto.ts         ← OTP + API-key generation, peppered hashing
    email.ts          ← Resend wrapper (falls back to console in dev)
    nowpayments.ts    ← NOWPayments client + IPN signature verification
    pricing.ts        ← per-model rates and cost calculation
    rate-limit.ts     ← Upstash Redis + in-memory fallback
    fx.ts             ← USD→INR rate for UPI display
    account.ts        ← OTP issue/consume, API-key mint
    validate.ts       ← tiny JSON-response + zod helpers
prisma/
  schema.prisma       ← users / api_keys / usage_logs / billing / referrals / otps
  seed.ts             ← creates the admin user
```

---

## Using your gateway like the Anthropic SDK

After a user mints a key in `/dashboard/keys`, they point their existing SDK at
your base URL:

```python
from anthropic import Anthropic

client = Anthropic(
    api_key="fm_oa_xxxxxxxxxxxx",
    base_url="https://your-gateway.com",   # YOUR app URL
)

resp = client.messages.create(
    model="claude-opus-4-7",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hi"}],
)
```

TypeScript:

```ts
import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic({
  apiKey: 'fm_oa_xxxxxxxxxxxx',
  baseURL: 'https://your-gateway.com',
})
```

The proxy supports both streaming (`stream: true`) and non-streaming. Usage is
parsed from `message_start` + `message_delta` SSE frames and the user is debited
based on `pricing.ts` markup (default 35%).

---

## Configuring the integrations

### Anthropic (required)

- Get an API key from [console.anthropic.com](https://console.anthropic.com).
- Put it in `ANTHROPIC_API_KEY`. The gateway uses this for all upstream calls;
  it is never exposed to users.

### NOWPayments (crypto)

- Create an account at [account.nowpayments.io](https://account.nowpayments.io).
- Generate an API key → put in `NOWPAYMENTS_API_KEY`.
- Set an IPN Secret → put in `NOWPAYMENTS_IPN_SECRET`.
- Add your callback URL in NOWPayments: `https://your-gateway.com/api/billing/crypto/webhook`
- The wire protocol matches the bot in `Shop_ai-main` 1:1 — same `POST /v1/payment`,
  same `X-NOWPAYMENTS-SIG` HMAC-SHA512 verification on the IPN.

### UPI (India)

- `UPI_ID=your-vpa@bank` in `.env`.
- Users see the VPA, transfer manually, upload a screenshot.
- Admin reviews in `/admin/payments` and clicks **Approve** → balance credited.

### Resend (email OTP)

- Free tier: 3000 emails/month.
- Set `RESEND_API_KEY` and `EMAIL_FROM="<Name> <you@your-domain.com>"`.
- For local dev with no key, OTPs print to the server console.

### Upstash Redis (rate limit, optional)

- Without Redis, rate limits use an in-process map. Fine for a single instance.
- Add `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` for shared-state limits.

---

## Deploying to Vercel

1. Switch `prisma/schema.prisma` `datasource` to `postgresql`.
2. Add a Postgres database (Vercel Postgres, Neon, Supabase).
3. In Vercel project settings, paste all `.env` values.
4. `vercel deploy` (or push to GitHub with auto-deploy).
5. After the first deploy, run `npx prisma migrate deploy && npx prisma db seed`
   in the Vercel CLI to provision tables + the admin user.

---

## Admin email

Hard-coded via `ADMIN_EMAIL` env var (default: `samcoper656@gmail.com`).
Only this email can request an admin OTP. To rotate:

1. Update `ADMIN_EMAIL` in env.
2. In Prisma Studio (`npm run db:studio`), flip the old user's `isAdmin` to `false`.
3. Visit `/admin/login` with the new email — first login auto-creates the admin row.

---

## Pricing & markup

Edit `src/lib/pricing.ts`:

- `MARKUP_BPS` — basis points above Anthropic's wholesale price. Default 3500 (35%).
- `ANTHROPIC_PRICING` — per-model rates per million tokens. Refresh from
  `https://platform.claude.com/docs/en/about-claude/models/overview.md` after
  Anthropic releases new prices.

---

## What's NOT in here yet (and how to add it)

- **Webhook for low-balance** — easy: add to `debitAndLog` in the proxy.
- **Object storage for UPI proofs** — currently stored inline (base64 data URL).
  For production, replace with S3 / R2 / Vercel Blob in `/api/billing/upi/submit`.
- **`/v1/messages/count_tokens`** — Anthropic exposes a token-counting endpoint.
  Mirror it the same way as `/v1/messages` (no billing).
- **OpenAI-compatible adapter** — if you want to also support OpenAI's wire
  format, add `/v1/chat/completions` and translate between the two.
- **Multi-provider routing (LiteLLM-style)** — the proxy is single-provider
  today. To add Groq/Gemini/etc., introduce a `lib/providers.ts` registry and
  route on the model string.

---

## License

Use however you like. Self-hosted; you own the data, you handle compliance.
