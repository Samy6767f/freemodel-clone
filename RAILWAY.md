# Migrating Achilles from Vercel to Railway

Vercel meters function execution time, so a council gateway gets expensive
fast. Railway runs Next.js as a long-lived server (no GB-h metering, no 60s
function cap), which is a much better fit. After the trial credit, expect
$5-15/mo depending on traffic.

This is a 30-minute migration. Nothing in the code base has to change for
Railway specifically — `railway.toml` + a build script swap is all that's
needed. The hardest part is recopying env vars from Vercel and updating
NOWPayments' callback URL.

---

## 1 · Create the Railway project

1. Sign up at [railway.app](https://railway.app) — GitHub login is fastest.
2. Click **New Project → Deploy from GitHub repo** → pick `freemodel-clone`.
3. Railway will start the first build immediately. It will probably fail
   because env vars aren't set yet. That's expected — fix it in step 3.

---

## 2 · Add a Postgres database

1. In your Railway project, click **+ New → Database → Add PostgreSQL**.
2. Railway provisions an instance and auto-injects a `DATABASE_URL` env
   var into every other service in the project. Prisma reads it directly
   on every build + at runtime — no extra config required.

> Postgres on Railway costs $0/mo in CPU/RAM while idle — you only pay
> for active query time + storage. Expect $1-3/mo for our usage pattern.

---

## 3 · Copy every env var from Vercel

In Vercel → freemodel-clone → **Settings → Environment Variables**, export
or copy each key. Then paste them all into Railway's service → **Variables**.

Required:

```
SESSION_SECRET=<your existing value>
ADMIN_EMAIL=samcoper656@gmail.com

GROQ_API_KEY=<...>
GEMINI_API_KEY=<...>
CEREBRAS_API_KEY=<...>
NVIDIA_API_KEY=<...>
OPENROUTER_API_KEY=<...>
MISTRAL_API_KEY=<...>
SAMBANOVA_API_KEY=<...>
ZAI_API_KEY=<...>
AI21_API_KEY=<...>
HF_API_KEY=<...>
COHERE_API_KEY=<...>

RESEND_API_KEY=<...>
EMAIL_FROM=Achilles <onboarding@resend.dev>

NOWPAYMENTS_API_KEY=<...>
NOWPAYMENTS_IPN_SECRET=<...>

UPI_ID=<...>

TURNSTILE_SITE_KEY=<...>
TURNSTILE_SECRET_KEY=<...>

UPSTASH_REDIS_REST_URL=<...>
UPSTASH_REDIS_REST_TOKEN=<...>
```

⚠️ DO NOT copy `DATABASE_URL` from Vercel — Railway sets it from its own
Postgres add-on. Also leave `APP_URL` blank for now — we set it in step 5.

Add one Railway-specific extra:

```
CRON_SECRET=<a long random string, e.g. openssl rand -hex 32>
```

This protects the Observer cron endpoint. Save and let Railway redeploy.

---

## 4 · First successful deploy

Watch the build log under **Deployments**. You should see:

```
✓ Generated Prisma Client
🚀 Your database is now in sync with your Prisma schema.
✓ admin user ready: samcoper656@gmail.com
✓ Compiled successfully
```

If the build fails, the top error is usually a missing env var. Add it and
trigger a redeploy with the ⋯ menu on the deployment row.

---

## 5 · Get your Railway URL and wire it up

Once the deploy succeeds:

1. In the service → **Settings → Domains → Generate Domain**. You get
   something like `achilles-production-a1b2.up.railway.app`.
2. Add a new env var:
   ```
   APP_URL=https://achilles-production-a1b2.up.railway.app
   ```
3. Railway auto-redeploys on env-var change. Wait 30 seconds.

Then update NOWPayments:

1. NOWPayments dashboard → **Settings → Notifications → IPN Callback URL**
2. Set it to `https://<your-railway-domain>/api/billing/crypto/webhook`
3. Save. New invoices will now hit the right place.

(Optional) Update Turnstile:

1. Cloudflare → Turnstile → your site → **Settings**
2. Add the Railway domain to the allowed hostnames list.

---

## 6 · Set up the Observer cron

Railway doesn't have a built-in cron in the Starter plan. Use any external
cron service to hit `/api/cron/observer` every 6 hours.

**Easiest: [cron-job.org](https://cron-job.org)** (free, no signup card).

1. Sign up. Create a new cron job.
2. URL: `https://<your-railway-domain>/api/cron/observer`
3. Schedule: `Every 6 hours` (or custom cron `0 */6 * * *`)
4. Method: `GET`
5. **Advanced → Custom request headers**: add
   ```
   Authorization: Bearer <the CRON_SECRET you set in step 3>
   ```
6. Save. First fire happens within the hour.

Verify it works: in Railway, **Logs** should show a `GET /api/cron/observer
200` line. The admin Observer page should show a new report after each fire.

---

## 7 · Smoke test the new deploy

1. Visit your Railway domain in a browser. Landing page should load.
2. **Sign up** with a new email — captcha widget should render.
3. `/admin/login` → sign in with admin password → run `/admin/health`. All
   16+ champions should show ✓ alive as before.
4. `/dashboard/playground` → type a prompt → council runs without the 60s
   Vercel cap.
5. Open a crypto invoice from `/plans → Pay $10`. Confirm the IPN callback
   URL on the NOWPayments invoice page shows your Railway domain, not
   localhost or the old Vercel URL.

---

## 8 · Turn off the Vercel project

After ~24 hours of running on Railway with no issues:

1. Vercel → freemodel-clone → **Settings → General → Delete Project**.
2. Or leave it paused (Settings → Pause Deployments) as a fallback for a
   week, then delete.

The repo on GitHub still serves both — Railway watches `main` for
deploys, Vercel was watching the same branch. Pausing Vercel just stops
it from rebuilding.

---

## Custom domain (optional)

When you're ready to drop the `*.up.railway.app` URL:

1. Buy a domain (Cloudflare Registrar, Namecheap, etc.) — usually $10-15/yr.
2. Railway → service → **Settings → Domains → Custom Domain** → enter your
   domain. Railway gives you a CNAME to point at.
3. In your DNS provider, add the CNAME.
4. Update `APP_URL`, NOWPayments callback URL, and Turnstile allowed
   hostnames to use the new domain.
5. Railway provisions a free Let's Encrypt cert automatically.

---

## Cost estimate

Railway charges per resource-second. For our workload (small Next.js app +
small Postgres + idle most of the time + bursts when users call the
council):

- App container: ~$3-7/mo
- Postgres: ~$1-3/mo
- Bandwidth: $0/mo until ~100GB

Total: **~$5-10/mo** at low traffic. Trial credit ($5) covers the first
~3 weeks free.

Compare to Vercel Pro at $20/mo or staying on Hobby and constantly hitting
limits — Railway wins for this app pattern.
