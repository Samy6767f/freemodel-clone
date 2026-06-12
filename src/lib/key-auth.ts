// Shared API-key authentication for /v1/chat/completions, /v1/messages, and
// any future gateway endpoint. Centralised so the prefix migration only has
// to be applied in one place.
//
// Accepts the `ach_*` key format. Hard-rejects the retired `fm_oa_*` prefix
// with a clear "re-mint" message — the user-facing decision (force-revoke
// after the rename) is enforced here, not by deleting rows in the DB.
//
// Lookups: keys are stored peppered-hashed in ApiKey.hash. We pepper the
// supplied plaintext and look up by exact hash match.

import type { NextRequest } from 'next/server'
import { prisma } from './db'
import { pepperedHash, ACH_KEY_PREFIX, LEGACY_KEY_PREFIX } from './crypto'

export type AuthOk = {
  ok: true
  apiKey: NonNullable<Awaited<ReturnType<typeof loadApiKey>>>
}
export type AuthErr = {
  ok: false
  status: number
  type: string
  message: string
}

/** Extract the user's plaintext key from the request, accepting either:
 *    - x-api-key: <key>          (Anthropic style)
 *    - Authorization: Bearer …   (OpenAI style)
 */
export function extractKey(req: NextRequest): string | null {
  const xApiKey = req.headers.get('x-api-key')
  if (xApiKey) return xApiKey.trim()
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim()
  return bearer || null
}

async function loadApiKey(keyHash: string) {
  return prisma.apiKey.findUnique({
    where: { hash: keyHash },
    include: { user: true },
  })
}

/** Validate the inbound key and return either { ok, apiKey } or
 *  { ok: false, status, message }. Caller renders the error in the wire
 *  format appropriate to the endpoint (OpenAI vs Anthropic). */
export async function authenticateKey(req: NextRequest): Promise<AuthOk | AuthErr> {
  const plain = extractKey(req)
  if (!plain) {
    return {
      ok: false, status: 401, type: 'authentication_error',
      message: 'Missing API key. Pass it as x-api-key or Authorization: Bearer.',
    }
  }

  // Hard-reject the retired prefix with a clear re-mint message.
  if (plain.startsWith(LEGACY_KEY_PREFIX)) {
    return {
      ok: false, status: 401, type: 'key_retired',
      message: `Your ${LEGACY_KEY_PREFIX} key was retired in the Achilles migration. Mint a new ${ACH_KEY_PREFIX} key at /dashboard/keys.`,
    }
  }

  if (!plain.startsWith(ACH_KEY_PREFIX)) {
    return {
      ok: false, status: 401, type: 'authentication_error',
      message: `Malformed key. Achilles keys begin with "${ACH_KEY_PREFIX}".`,
    }
  }

  const keyHash = pepperedHash(plain)
  const apiKey = await loadApiKey(keyHash)
  if (!apiKey || apiKey.revokedAt) {
    return {
      ok: false, status: 401, type: 'authentication_error',
      message: 'Invalid or revoked API key.',
    }
  }
  if (apiKey.user.isBanned) {
    return {
      ok: false, status: 403, type: 'permission_error',
      message: 'Account suspended.',
    }
  }
  if (apiKey.user.balanceCents <= 0) {
    return {
      ok: false, status: 402, type: 'billing_error',
      message: 'Insufficient balance. Top up at /plans.',
    }
  }

  return { ok: true, apiKey }
}

/** Mark the key's lastUsedAt without blocking the request. */
export function touchLastUsed(apiKeyId: number) {
  void prisma.apiKey.update({
    where: { id: apiKeyId },
    data: { lastUsedAt: new Date() },
  }).catch(() => {})
}
