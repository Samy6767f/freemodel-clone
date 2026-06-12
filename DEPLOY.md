# Deploying to Vercel

This is the start-to-finish recipe. Follow in order; first deploy takes ~15 minutes.

## What you'll need before you start

- A GitHub (or GitLab / Bitbucket) account
- A [Vercel](https://vercel.com) account (free Hobby tier is enough to start)
- An Anthropic API key ([console.anthropic.com](https://console.anthropic.com))
- A Resend API key ([resend.com](https://resend.com), 3000 emails/mo free)
- A NOWPayments account ([nowpayments.io](https://nowpayments.io)) — only if you want crypto
- A Postgres database — easiest options:
  - **Neon** ([neon.tech](https://neon.tech)) — free tier, 1-click on Vercel marketplace
  - **Vercel Postgres** — built into Vercel, same dashboard
  - **Supabase** ([supabase.com](https://supabase.com)) — free tier, also fine

---

## Step 1 — Push the project to GitHub

```bash
cd ~/Desktop/freemodel-clone

git init
git add .
git commit -m "freemodel clone — initial"
```

Create a new **empty** GitHub repo (no README, no .gitignore — we already have those), then:

```bash
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/freemodel-clone.git
git push -u origin main
```

> The repo can be private. Vercel works fine with private repos.

---

## Step 2 — Provision a Postgres database

### Easiest: Neon via Vercel marketplace

1. Go to [vercel.com/dashboard](https://vercel.com/dashboard) → top menu → **Storage**
2. Click **Create Database** → **Neon Serverless Postgres** → pick the free plan
3. Give it a name like `freemodel-db`, region close to you, **Create**
4. On the database page, click **`.env.local`** tab → copy the two lines starting with `DATABASE_URL=` and `DIRECT_URL=`. Keep them open in another tab — you'll paste them in Step 4.

### Alternative: Supabase

1. Create a Supabase project. In project settings → Database → Connection string:
   - Copy the **Transaction pooler** URL → that's `DATABASE_URL`
   - Copy the **Direct connection** URL → that's `DIRECT_URL`

---

## Step 3 — Import the repo into Vercel

1. Go to [vercel.com/new](https://vercel.com/new)
2. Pick your `freemodel-clone` repo → **Import**
3. **Framework Preset**: Next.js (auto-detected, don't change)
4. **Build Command**: leave as-is — `vercel.json` overrides it to run `npm run vercel-build` (this copies the Postgres schema into place, generates the Prisma client, pushes tables, seeds the admin, then `next build`s).
5. **Output Directory**: leave default
6. **Install Command**: leave default
7. **Don't click Deploy yet** — first set env vars (next step).

---

## Step 4 — Set environment variables

Still on the import screen, expand **Environment Variables** and add these. Apply them to **Production**, **Preview**, and **Development**.

| Variable | Value | Required |
|---|---|---|
| `DATABASE_URL` | Pooled Postgres URL from Step 2 | ✅ |
| `DIRECT_URL` | Direct Postgres URL from Step 2 (same as `DATABASE_URL` if no separate one) | ✅ |
| `SESSION_SECRET` | Run `openssl rand -base64 48` on your machine, paste the output | ✅ |
| `ADMIN_EMAIL` | `samcoper656@gmail.com` | ✅ |
| `APP_URL` | Leave blank for now — you'll fill in after first deploy | ⏸ |
| `ANTHROPIC_API_KEY` | Your `sk-ant-…` key | ✅ |
| `RESEND_API_KEY` | Your `re_…` key | ✅ (otherwise OTPs won't send in production) |
| `EMAIL_FROM` | `FreeModel <onboarding@resend.dev>` (dev) or `<you@your-verified-domain.com>` | ✅ |
| `NOWPAYMENTS_API_KEY` | Your NOWPayments API key | crypto only |
| `NOWPAYMENTS_IPN_SECRET` | Your NOWPayments IPN secret | crypto only |
| `UPI_ID` | `nag007@fam` (or your real UPI VPA) | for INR billing |
| `INR_FALLBACK_RATE` | `85.0` | optional |
| `SIGNUP_BONUS_CENTS` | `100` (= $1 trial) | optional |
| `REFERRAL_BONUS_CENTS` | `1000` (= $10 each side) | optional |
| `UPSTASH_REDIS_REST_URL` | from Upstash console | optional (rate limit) |
| `UPSTASH_REDIS_REST_TOKEN` | from Upstash console | optional |

Click **Deploy**.

The first build will take 2-3 minutes. Watch the logs — you should see:

```
✓ Generated Prisma Client
🚀 Your database is now in sync with your Prisma schema. (Postgres)
✓ admin user ready: samcoper656@gmail.com
✓ Compiled successfully
```

If the seed line says `⚠ seed skipped` or `⚠ seed failed` — your `DATABASE_URL` is wrong. Check Step 2 and redeploy.

---

## Step 5 — Set `APP_URL` and redeploy

Once the first deploy succeeds, Vercel gives you a URL like
`https://freemodel-clone-xyz.vercel.app`.

1. Vercel dashboard → your project → **Settings** → **Environment Variables**
2. Add `APP_URL` = `https://freemodel-clone-xyz.vercel.app` (the production URL)
3. Top of project → **Deployments** → click ⋯ on the latest → **Redeploy**

Why this matters: `APP_URL` is what your app tells NOWPayments to call back to, and what it embeds in referral links.

---

## Step 6 — Configure NOWPayments callback (only if using crypto)

1. NOWPayments dashboard → **Store Settings** → **IPN Callback URL**
2. Set it to: `https://YOUR-APP-URL/api/billing/crypto/webhook`
3. Save.

That's it for crypto — invoices will now credit users automatically.

---

## Step 7 — First admin login

1. Go to `https://YOUR-APP-URL/admin/login`
2. Enter `samcoper656@gmail.com`
3. Check the email inbox → 6-digit code
4. Paste → you're in `/admin`

If the email doesn't arrive: check Resend dashboard → Logs. If `EMAIL_FROM` is set to `onboarding@resend.dev`, Resend only delivers to addresses you've added to your Resend account. To send to arbitrary recipients you need to verify a domain in Resend and update `EMAIL_FROM` to use it.

---

## Step 8 — End-to-end test

1. Open a private window → `https://YOUR-APP-URL/login` → sign up with a test email
2. Mint a key at `/dashboard/keys` → copy it
3. From your machine:

   ```bash
   curl https://YOUR-APP-URL/v1/messages \
     -H "x-api-key: fm_oa_…" \
     -H "anthropic-version: 2023-06-01" \
     -H "Content-Type: application/json" \
     -d '{
       "model": "claude-opus-4-7",
       "max_tokens": 64,
       "messages": [{"role": "user", "content": "Hi"}]
     }'
   ```

4. Refresh `/dashboard/usage` — you should see the call with token counts and a cost in cents.
5. From `/admin` → **Users**, you can adjust the test user's balance up or down to verify the admin actions work.

If all four worked: you're live.

---

## Common issues

### "Cannot find module '.prisma/client/default'" at runtime

The Postgres schema didn't get installed. Vercel's `npm run vercel-build` should handle this, but if it's broken: redeploy after clearing the build cache. Project → Deployments → ⋯ → **Redeploy** → check **Use existing Build Cache** is OFF.

### "Authentication failed against database server"

`DATABASE_URL` is wrong, or your Neon/Supabase project was paused (free tiers auto-pause). Test the connection from your laptop:

```bash
npx prisma db push --schema=prisma/schema.production.prisma
```

(Set the env vars in your shell first.)

### Proxy times out at 60s

Anthropic responses for `max_tokens > ~16000` need streaming. Tell users to pass `stream: true` on big requests. The proxy preserves SSE end-to-end. For long thinking with `effort: "max"`, Vercel Hobby caps function duration at 60s — bump to Pro for 300s, or ask users to use streaming.

### `/admin/login` says nothing happens

Resend dropped the email because the recipient isn't on your Resend account (only happens while using `onboarding@resend.dev`). Verify a domain in Resend, then update `EMAIL_FROM` and redeploy.

### Pending UPI proofs not appearing

The screenshot is stored inline as a base64 data URL in the database. Vercel's serverless body limit is 4.5 MB; the cap in `/api/billing/upi/route.ts` is set to ~2.5 MB after base64 expansion. If users complain that uploads fail: the image is too big — tell them to compress, or migrate the proof storage to Vercel Blob.

---

## Updating after first deploy

```bash
# locally
git add -A
git commit -m "your change"
git push
```

Vercel auto-deploys on push to `main`. Each deploy re-runs `prisma db push` — but Prisma is smart enough to only apply the diff, so existing data is preserved.

For schema changes that destroy data (removing a column, changing a column type), you'll need to switch from `db push` to migrations. Edit `package.json` and replace the `vercel-build` step:

```
"vercel-build": "cp prisma/schema.production.prisma prisma/schema.prisma && prisma generate && prisma migrate deploy && tsx prisma/seed.ts && next build"
```

Then commit a `prisma/migrations/` folder generated locally with `npx prisma migrate dev`.

---

## Custom domain

1. Vercel dashboard → project → **Settings** → **Domains**
2. Add `gateway.yourdomain.com`
3. Set the DNS record Vercel shows you on your DNS provider
4. After it propagates, update `APP_URL` env var → redeploy
5. Update the NOWPayments IPN URL to point at the new domain too
