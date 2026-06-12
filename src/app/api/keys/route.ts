// POST /api/keys (create)
// DELETE /api/keys/[id] (revoke) — see [id]/route.ts
//
// Gated on Telegram verification — users must verify their Telegram before
// minting keys. This gives us a guaranteed delivery channel for password
// resets + low-balance alerts, and adds a layer of bot-prevention beyond
// the signup captcha.

import { NextRequest } from 'next/server'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { mintApiKey } from '@/lib/account'
import { features } from '@/lib/env'
import { jsonError, jsonOk } from '@/lib/validate'

export async function POST(req: NextRequest) {
  try {
    const user = await requireUserApi()
    // If Telegram is configured, require verification before minting.
    // If the operator hasn't set up Telegram, this gate is no-op so minting
    // still works in dev.
    if (features.telegram && !user.telegramVerifiedAt) {
      return jsonError(
        403,
        'Verify your Telegram before minting API keys — visit /dashboard/keys for the verification link.',
      )
    }
    const body = await req.json().catch(() => ({}))
    const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 64) : undefined
    const k = await mintApiKey(user.id, label)
    return jsonOk({
      id: k.id,
      plain: k.plain,
      prefix: k.prefix,
      label: k.label ?? null,
      createdAt: k.createdAt.toISOString(),
    })
  } catch (e) {
    return errorResponse(e)
  }
}
