// POST /api/auth/telegram/start
// User-triggered. Generates a unique startCode for the user (or re-uses an
// existing one if already pending) and returns the t.me deep link they
// should open to verify.

import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/db'
import { requireUserApi, errorResponse } from '@/lib/auth'
import { features } from '@/lib/env'
import { verifyDeepLink } from '@/lib/telegram'
import { jsonError, jsonOk } from '@/lib/validate'

export async function POST() {
  try {
    if (!features.telegram) {
      return jsonError(503, 'Telegram verification not configured.')
    }
    const user = await requireUserApi()
    if (user.telegramVerifiedAt) {
      return jsonOk({ ok: true, alreadyVerified: true })
    }

    // Reuse the existing startCode if one is pending — this means the user
    // can click the link multiple times without invalidating it.
    let code = user.telegramStartCode
    if (!code) {
      code = randomBytes(9).toString('base64url')
      await prisma.user.update({
        where: { id: user.id },
        data: { telegramStartCode: code },
      })
    }

    return jsonOk({ ok: true, url: verifyDeepLink(code), code })
  } catch (e) {
    return errorResponse(e)
  }
}
