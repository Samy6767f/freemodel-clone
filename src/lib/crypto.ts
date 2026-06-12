// Small crypto / id helpers. All hashes use SHA-256 with the session secret as
// pepper so that a stolen DB snapshot alone cannot brute-force back to plaintext.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { env } from './env'

// ── Password hashing (scrypt, no native deps) ──────────────────
//
// Format stored in User.passwordHash: `scrypt$<salt-hex>$<key-hex>`. The
// session secret pepper is mixed in via env so a leaked DB alone can't be
// brute-forced offline.

const SCRYPT_KEY_LEN = 64
const SCRYPT_COST = 16384  // N — tunable; 16384 ≈ 100ms on Vercel hobby

export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex')
  const key  = scryptSync(`${env.sessionSecret}::${plain}`, salt, SCRYPT_KEY_LEN, { N: SCRYPT_COST }).toString('hex')
  return `scrypt$${salt}$${key}`
}

export function verifyPassword(plain: string, stored: string | null | undefined): boolean {
  if (!stored) return false
  const [tag, salt, expectedHex] = stored.split('$')
  if (tag !== 'scrypt' || !salt || !expectedHex) return false
  let derived: Buffer
  try {
    derived = scryptSync(`${env.sessionSecret}::${plain}`, salt, SCRYPT_KEY_LEN, { N: SCRYPT_COST })
  } catch { return false }
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

// ── Existing helpers ──────────────────────────────────────────

/** SHA-256 with the app pepper. Used for OTPs and API keys. */
export function pepperedHash(input: string): string {
  return createHash('sha256').update(`${env.sessionSecret}::${input}`).digest('hex')
}

/** Constant-time equality on strings of equal length. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

/** 6-digit numeric OTP. Padded so leading zeros are kept. */
export function generateOtp(): string {
  const buf = randomBytes(4)
  const n = buf.readUInt32BE(0) % 1_000_000
  return n.toString().padStart(6, '0')
}

/** API key in the format `ach_<32 hex chars>`. The "ach" segment matches
 *  the Achilles brand. Older keys started with `fm_oa_` — those are now
 *  rejected at the gateway with a re-mint message. */
export const ACH_KEY_PREFIX = 'ach_'
export const LEGACY_KEY_PREFIX = 'fm_oa_'

export function generateApiKey(): { plain: string; prefix: string; hash: string } {
  const raw = randomBytes(24).toString('hex')
  const plain = `${ACH_KEY_PREFIX}${raw}`
  // Prefix shown in the dashboard list view; full key is shown once on create.
  const prefix = plain.slice(0, 12) + '…'
  const hash = pepperedHash(plain)
  return { plain, prefix, hash }
}

/** Short referral code (8 chars, URL-safe). */
export function generateReferralCode(): string {
  return randomBytes(6).toString('base64url').slice(0, 8)
}
