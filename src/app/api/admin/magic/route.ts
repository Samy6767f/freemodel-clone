// POST /api/admin/magic
// Admin-only. Generates a single-use, short-lived login token for an arbitrary
// email. Used to bypass Resend's free-tier sender restriction when delivering
// OTPs to addresses the admin can't add to their Resend account.
//
// Implementation: reuse the OtpCode table with purpose='magic_link'. We store
// a peppered hash of a 32-byte URL-safe token (not a 6-digit code) in codeHash.

import { NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { pepperedHash } from '@/lib/crypto'
import { requireAdminApi, errorResponse } from '@/lib/auth'
import { emailSchema, jsonError, jsonOk } from '@/lib/validate'

const schema = z.object({ email: emailSchema })
const TTL_MIN = 15

export async function POST(req: NextRequest) {
  try {
    await requireAdminApi()
    let body: z.infer<typeof schema>
    try {
      body = schema.parse(await req.json())
    } catch {
      return jsonError(400, 'Invalid email.')
    }

    // 32-byte URL-safe token — too long to brute-force.
    const token = randomBytes(24).toString('base64url')
    const codeHash = pepperedHash(`magic:${token}`)
    const expiresAt = new Date(Date.now() + TTL_MIN * 60 * 1000)

    await prisma.otpCode.create({
      data: {
        email: body.email,
        codeHash,
        purpose: 'magic_link',
        expiresAt,
      },
    })

    return jsonOk({ token, expiresAt: expiresAt.getTime() })
  } catch (e) {
    return errorResponse(e)
  }
}
