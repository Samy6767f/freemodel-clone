// POST /api/auth/telegram/webhook
//
// Telegram pushes every message the bot receives here. We only care about
// /start <startCode> messages — those mean a user is trying to verify.
// Everything else is acknowledged with 200 OK and ignored.
//
// Webhook URL is registered once via:
//   curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
//     -d url=https://<app>/api/auth/telegram/webhook \
//     -d secret_token=<TELEGRAM_WEBHOOK_SECRET>
//
// Telegram echoes the secret_token in the X-Telegram-Bot-Api-Secret-Token
// header on every call — we verify it before processing anything.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { env, features } from '@/lib/env'
import { sendTelegramMessage } from '@/lib/telegram'

export async function POST(req: NextRequest) {
  if (!features.telegram) {
    return new Response(JSON.stringify({ ok: false, error: 'telegram_disabled' }), { status: 503 })
  }

  // Webhook auth — Telegram pings us with the secret in this header.
  const incomingSecret = req.headers.get('x-telegram-bot-api-secret-token') ?? ''
  if (env.telegramWebhookSecret && incomingSecret !== env.telegramWebhookSecret) {
    return new Response('forbidden', { status: 403 })
  }

  let update: any
  try { update = await req.json() } catch {
    return new Response('bad json', { status: 400 })
  }

  // We only handle text messages from the start of a private chat.
  const msg = update?.message
  const text: string | undefined = msg?.text
  const chatId: number | string | undefined = msg?.chat?.id
  if (!text || chatId == null) {
    return Response.json({ ok: true })
  }

  // Look for /start <code> — that's what the t.me deep link sends.
  const m = /^\/start(?:@\w+)?\s+(\S+)/.exec(text.trim())
  if (!m) {
    return Response.json({ ok: true })
  }
  const startCode = m[1]

  const user = await prisma.user.findUnique({ where: { telegramStartCode: startCode } })
  if (!user) {
    // Unknown code — could be expired, replayed, or guessed.
    await sendTelegramMessage(chatId, 'That verification link is invalid or already used. Generate a fresh one from your Achilles dashboard.')
    return Response.json({ ok: true })
  }

  if (user.telegramVerifiedAt) {
    await sendTelegramMessage(chatId, '✓ Already verified. You\'re good to go — mint your API keys at /dashboard/keys.')
    return Response.json({ ok: true })
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      telegramChatId: BigInt(chatId as any),
      telegramVerifiedAt: new Date(),
      telegramStartCode: null,
    },
  })

  await sendTelegramMessage(
    chatId,
    `✓ *Verified — welcome, ${user.email}.*\n\nFrom now on:\n• You can mint API keys at /dashboard/keys\n• If you forget your password, the magic-link will arrive here\n• You'll get a ping when your balance is low`,
  )

  return Response.json({ ok: true })
}

export const runtime = 'nodejs'
