// Centralized env-var loader.
//
// We deliberately do NOT throw at module-load time for missing required vars:
// `next build` and `next lint` instantiate this module before any runtime env
// is present (e.g. on CI without a .env file), which would crash the build.
// Instead we return a placeholder at build time and throw on first *runtime*
// access if it's still missing. Plain dev/runtime crashes loudly, build does not.

const IS_BUILD = process.env.NEXT_PHASE === 'phase-production-build'

function required(name: string): string {
  const v = process.env[name]
  if (v) return v
  if (IS_BUILD) return ''
  throw new Error(`Missing required env var: ${name}`)
}

function optional(name: string, fallback = ''): string {
  return process.env[name] ?? fallback
}

function intOrDefault(name: string, fallback: number): number {
  const v = process.env[name]
  if (!v) return fallback
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? n : fallback
}

function floatOrDefault(name: string, fallback: number): number {
  const v = process.env[name]
  if (!v) return fallback
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : fallback
}

export const env = {
  appUrl: optional('APP_URL', 'http://localhost:3000'),
  nodeEnv: optional('NODE_ENV', 'development'),

  databaseUrl: required('DATABASE_URL'),
  sessionSecret: required('SESSION_SECRET'),

  adminEmail: optional('ADMIN_EMAIL', 'samcoper656@gmail.com').toLowerCase(),

  resendApiKey: optional('RESEND_API_KEY'),
  emailFrom: optional('EMAIL_FROM', 'Achilles <onboarding@resend.dev>'),

  anthropicApiKey: optional('ANTHROPIC_API_KEY'),

  // ── Council providers ───────────────────────────────────
  groqApiKey:      optional('GROQ_API_KEY'),
  cerebrasApiKey:  optional('CEREBRAS_API_KEY'),
  nvidiaApiKey:    optional('NVIDIA_API_KEY'),
  openrouterApiKey: optional('OPENROUTER_API_KEY'),
  geminiApiKey:    optional('GEMINI_API_KEY'),
  mistralApiKey:   optional('MISTRAL_API_KEY'),
  sambanovaApiKey: optional('SAMBANOVA_API_KEY'),
  zaiApiKey:       optional('ZAI_API_KEY'),
  ai21ApiKey:      optional('AI21_API_KEY'),
  hfApiKey:        optional('HF_API_KEY'),
  cohereApiKey:    optional('COHERE_API_KEY'),

  // DeepSeek + xAI: extra OpenAI-compatible providers.
  deepseekApiKey:  optional('DEEPSEEK_API_KEY'),
  xaiApiKey:       optional('XAI_API_KEY'),
  cloudflareApiKey:   optional('CLOUDFLARE_API_KEY'),
  cloudflareAccountId: optional('CLOUDFLARE_ACCOUNT_ID'),

  // ── Web-search backends (free-tier chain: Tavily → SearXNG → DDG → Wikipedia → Serper) ──
  tavilyApiKey:    optional('TAVILY_API_KEY'),
  serperApiKey:    optional('SERPER_API_KEY'),
  searxngUrl:      optional('SEARXNG_URL', 'https://searx.be'),

  nowPaymentsApiKey: optional('NOWPAYMENTS_API_KEY'),
  nowPaymentsIpnSecret: optional('NOWPAYMENTS_IPN_SECRET'),

  upiId: optional('UPI_ID', 'nag007@fam'),
  inrFallbackRate: floatOrDefault('INR_FALLBACK_RATE', 85.0),

  upstashRedisUrl: optional('UPSTASH_REDIS_REST_URL'),
  upstashRedisToken: optional('UPSTASH_REDIS_REST_TOKEN'),

  signupBonusCents: intOrDefault('SIGNUP_BONUS_CENTS', 100),
  referralBonusCents: intOrDefault('REFERRAL_BONUS_CENTS', 1000),

  // Cloudflare Turnstile (deprecated — kept so old env vars don't crash boot).
  turnstileSiteKey:   optional('TURNSTILE_SITE_KEY'),
  turnstileSecretKey: optional('TURNSTILE_SECRET_KEY'),

  // Google reCAPTCHA v3 (current bot verification on signup).
  recaptchaSiteKey:   optional('RECAPTCHA_SITE_KEY'),
  recaptchaSecretKey: optional('RECAPTCHA_SECRET_KEY'),
  recaptchaMinScore:  floatOrDefault('RECAPTCHA_MIN_SCORE', 0.5),

  // RapidAPI key (used for world-time-api3 timezone lookups).
  // Set RAPID_API_KEY in your env — do not hardcode a key in source.
  rapidApiKey: optional('RAPID_API_KEY'),

  // Telegram bot relay (used as out-of-band channel for forgot-password
  // until Resend has a verified domain).
  telegramBotToken:    optional('TELEGRAM_BOT_TOKEN'),
  telegramBotUsername: optional('TELEGRAM_BOT_USERNAME'),
  // Admin's personal chat id (where forgot-password requests fall back to
  // when a user hasn't verified their own Telegram yet).
  telegramAdminChatId: optional('TELEGRAM_ADMIN_CHAT_ID'),
  // Secret echoed back by Telegram on every webhook call — set via
  // setWebhook?secret_token=… and verified server-side.
  telegramWebhookSecret: optional('TELEGRAM_WEBHOOK_SECRET'),

  // ── AI Observer (autonomous code improver) ──────────────────────────────
  // GITHUB_TOKEN : fine-grained PAT with `contents:write` + `metadata:read`
  // GITHUB_REPO  : "owner/repo" string, e.g. "sam/freemodel-clone"
  githubToken:        optional('GITHUB_TOKEN'),
  githubRepo:         optional('GITHUB_REPO'),
  observerBranch:     optional('OBSERVER_BRANCH', 'main'),
  observerCycleMs:    intOrDefault('OBSERVER_CYCLE_MS', 36_000_000),   
} as const

// Quick capability flags so handlers can degrade gracefully if a service isn't
// configured (e.g. crypto disabled until NOWPayments keys are set).
export const features = {
  email: Boolean(env.resendApiKey),
  proxy: Boolean(env.anthropicApiKey),
  crypto: Boolean(env.nowPaymentsApiKey && env.nowPaymentsIpnSecret),
  redis: Boolean(env.upstashRedisUrl && env.upstashRedisToken),
  turnstile: Boolean(env.turnstileSiteKey && env.turnstileSecretKey),
  recaptcha: Boolean(env.recaptchaSiteKey && env.recaptchaSecretKey),
  telegram: Boolean(env.telegramBotToken && env.telegramBotUsername),
  // Council requires at least one provider key to be usable. Each archetype
  // chain has multiple fallback providers; council.ts skips members whose key
  // is missing rather than failing. We no longer gate on Groq+Gemini
  // specifically — that was correct before the archetypes rebalance but is
  // now too strict: chains lead with Cerebras, Gemini Flash-Lite, Mistral etc.
  // and can run fine without either of those two specific keys.
  council: Boolean(
    env.groqApiKey ||
    env.geminiApiKey ||
    env.cerebrasApiKey ||
    env.mistralApiKey ||
    env.nvidiaApiKey ||
    env.sambanovaApiKey ||
    env.openrouterApiKey,
  ),
}
