import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { formatCents } from '@/lib/pricing'
import { env } from '@/lib/env'
import { getBaseUrl } from '@/lib/url'
import ReferralClient from './ReferralClient'

export default async function ReferralPage() {
  const user = await requireUser()

  const [signups, pending, paid, earned] = await Promise.all([
    prisma.referral.count({ where: { referrerUserId: user.id } }),
    prisma.referral.count({ where: { referrerUserId: user.id, creditedCents: 0 } }),
    prisma.referral.count({ where: { referrerUserId: user.id, creditedCents: { gt: 0 } } }),
    prisma.referral.aggregate({
      where: { referrerUserId: user.id },
      _sum: { creditedCents: true },
    }),
  ])

  const link = `${getBaseUrl()}/login?ref=${user.referralCode}`
  const totalEarned = earned._sum.creditedCents ?? 0
  const bonus = formatCents(env.referralBonusCents)

  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">referral</div>
        <h1 className="display text-4xl">
          Give <span className="italic text-gold">{bonus}</span>.
          Get <span className="italic text-gold">{bonus}</span>.
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          Share your link. Both of you get {bonus} in credit the moment your friend makes
          their first paid top-up — not just on signup. Keeps the brain fed; keeps the spam out.
        </p>
      </div>

      <div className="card card-glow">
        <ReferralClient link={link} code={user.referralCode} />
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        <Stat label="Friends signed up"        value={String(signups)} />
        <Stat label="Waiting on first top-up"  value={String(pending)} muted />
        <Stat label="Cashed in"                value={String(paid)} accent />
      </div>

      <div className="card">
        <div className="flex items-center justify-between">
          <div>
            <div className="eyebrow">total earned</div>
            <div className="display text-3xl text-gold mt-1">{formatCents(totalEarned)}</div>
          </div>
          <div className="text-right text-xs font-mono text-ivory/40 max-w-[200px] leading-relaxed">
            {pending > 0
              ? `${pending} friend${pending > 1 ? 's' : ''} still on trial — you'll earn ${formatCents(env.referralBonusCents * pending)} more if they top up.`
              : signups === 0
                ? 'No referrals yet. Share your link.'
                : 'Everyone you referred has paid. Nice.'}
          </div>
        </div>
      </div>

      <details className="card">
        <summary className="cursor-pointer text-sm text-ivory/70 font-medium">
          Why don&apos;t we pay on signup?
        </summary>
        <div className="mt-3 text-sm text-ivory/55 leading-relaxed space-y-2">
          <p>
            Free signups are too easy to farm. If we credited {bonus} the moment someone signed up,
            you&apos;d see throwaway emails farmed by bots inside a week.
          </p>
          <p>
            Instead, the {bonus} unlocks for <em>both of you</em> the first time your friend
            tops up real money — even $10 is enough. That keeps the system real and
            keeps your earnings real.
          </p>
        </div>
      </details>
    </div>
  )
}

function Stat({ label, value, accent, muted }: { label: string; value: string; accent?: boolean; muted?: boolean }) {
  return (
    <div className="card">
      <div className="eyebrow">{label}</div>
      <div className={`mt-1 text-3xl ${
        accent ? 'text-gold font-display' :
        muted ? 'text-ivory/50 font-semibold' :
        'text-ivory font-semibold'
      }`}>{value}</div>
    </div>
  )
}
