// Telegram bot relay.
//
// Used for:
//   • Telegram-verification flow (users must verify before minting keys)
//   • Forgot-password delivery (magic link goes to user's chat, not email)
//   • Out-of-band admin alerts
//
// Setup:
//   1. @BotFather in Telegram → /newbot → get TELEGRAM_BOT_TOKEN +
//      TELEGRAM_BOT_USERNAME.
//   2. After deploying, register the webhook ONCE:
//        curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
//          -d url=https://<APP>/api/auth/telegram/webhook \
//          -d secret_token=<TELEGRAM_WEBHOOK_SECRET>
//   3. Optionally set TELEGRAM_ADMIN_CHAT_ID to receive admin alerts.

import { env, features } from './env'

const TG_BASE = 'https://api.telegram.org'

export async function sendTelegramMessage(
  chatId: string | number | bigint,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!features.telegram) {
    return { ok: false, error: 'Telegram not configured.' }
  }
  try {
    const r = await fetch(`${TG_BASE}/bot${env.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: typeof chatId === 'bigint' ? chatId.toString() : chatId,
        text,
        parse_mode: 'Markdown',
        // Crucial: Telegram pre-renders URLs by fetching them, which would
        // burn a one-time magic link. Disabled.
        disable_web_page_preview: true,
      }),
    })
    if (!r.ok) {
      const body = await r.text().catch(() => '')
      return { ok: false, error: `Telegram HTTP ${r.status}: ${body.slice(0, 200)}` }
    }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Telegram unreachable.' }
  }
}

/** Build the deep link a user taps to start their verification chat. */
export function verifyDeepLink(startCode: string): string {
  return `https://t.me/${env.telegramBotUsername}?start=${startCode}`
}
