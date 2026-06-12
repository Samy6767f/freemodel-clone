# Setup walkthrough (first-time)

This is the abbreviated, step-by-step recipe. See `README.md` for the full reference.

## 1. Install dependencies

```bash
cd ~/Desktop/freemodel-clone
npm install
```

If `npm install` is slow, `pnpm install` is faster.

## 2. Configure env

```bash
cp .env.example .env
```

Open `.env` and set at minimum:

- `SESSION_SECRET` — `openssl rand -base64 48`
- `ANTHROPIC_API_KEY` — your real Anthropic key

For local dev you can leave Resend / NOWPayments empty. OTPs print to the
terminal, and the billing UI will say "Crypto payments are not configured."

## 3. Initialize the database

```bash
npm run db:push    # creates dev.db with all tables
npm run db:seed    # creates the admin user row
```

## 4. Run

```bash
npm run dev
```

Open `http://localhost:3000`.

## 5. First admin login

1. Go to `http://localhost:3000/admin/login`
2. Enter `samcoper656@gmail.com`
3. Look at your terminal — the OTP is printed in the console (until you add
   `RESEND_API_KEY`)
4. Paste the 6-digit code and you're in.

## 6. First user signup (test the flow)

1. In a different browser / private window, go to `http://localhost:3000/login`.
2. Enter any email → OTP printed to terminal → paste it.
3. You'll land on `/dashboard` with $1 of starter credit.
4. Go to `/dashboard/keys` and mint a key. The plaintext is shown once.
5. From a terminal, hit the proxy:

   ```bash
   curl http://localhost:3000/v1/messages \
     -H "x-api-key: YOUR_FM_KEY" \
     -H "anthropic-version: 2023-06-01" \
     -H "Content-Type: application/json" \
     -d '{
       "model": "claude-opus-4-7",
       "max_tokens": 64,
       "messages": [{"role": "user", "content": "Hi"}]
     }'
   ```

   You should see a normal Anthropic response. Refresh `/dashboard/usage` — the
   call appears with token counts and cost.

## 7. NOWPayments — webhook URL

When you do enable crypto, set the IPN callback in NOWPayments to:

```
https://YOUR_PUBLIC_URL/api/billing/crypto/webhook
```

For local testing, expose your dev server via `ngrok http 3000` (or Cloudflare
Tunnel) and use that URL.

## 8. Deploying

See README → "Deploying to Vercel". Switch to Postgres before going live.
