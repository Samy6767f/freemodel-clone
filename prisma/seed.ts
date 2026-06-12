// Seed: creates the admin user with the locked email. No password — auth is
// always OTP-to-email. Idempotent (`upsert`), safe to run on every deploy.
//
// Runs as part of `vercel-build`. If DATABASE_URL is missing or unreachable
// (first-ever push, no DB attached yet, network blip) we WARN and exit 0 so
// the rest of the build can still complete. The next deploy will seed.

import { PrismaClient } from '@prisma/client'

function randomCode(): string {
  return Math.random().toString(36).slice(2, 10)
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn('⚠ seed skipped: DATABASE_URL is not set')
    return
  }

  const prisma = new PrismaClient()
  try {
    const adminEmail = (process.env.ADMIN_EMAIL || 'samcoper656@gmail.com').toLowerCase()
    const admin = await prisma.user.upsert({
      where: { email: adminEmail },
      update: { isAdmin: true },
      create: {
        email: adminEmail,
        name: 'Admin',
        isAdmin: true,
        referralCode: randomCode(),
        balanceCents: 0,
      },
    })
    console.log('✓ admin user ready:', admin.email)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  // Don't fail the Vercel build — log and continue.
  console.warn('⚠ seed failed (continuing build):', e?.message ?? e)
  process.exit(0)
})
