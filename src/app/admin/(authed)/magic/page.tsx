import { requireAdmin } from '@/lib/auth'
import MagicLinkClient from './MagicLinkClient'
import { getBaseUrl } from '@/lib/url'

export default async function MagicLinkPage() {
  await requireAdmin()
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">admin · access</div>
        <h1 className="display text-4xl">
          Issue a <span className="italic text-gold">magic link</span>.
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          Email delivery is restricted by Resend&apos;s shared sender — testers&apos; OTPs may not arrive.
          Generate a one-time login URL here and hand it to them directly. Each link expires in
          15 minutes and self-destructs after first use.
        </p>
      </div>
      <MagicLinkClient baseUrl={getBaseUrl()} />
    </div>
  )
}
