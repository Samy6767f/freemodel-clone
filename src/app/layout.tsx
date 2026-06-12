import Link from 'next/link'
import { getUserOrNull } from '@/lib/auth'

const NAV_LINKS = [
  { href: '/dashboard',            label: 'Overview',    icon: '◈' },
  { href: '/dashboard/playground', label: 'Playground',  icon: '⚔', highlight: true },
  { href: '/plans',                label: 'Plans',       icon: '◎' },
  { href: '/dashboard/keys',       label: 'API Keys',    icon: '⌘' },
  { href: '/docs',                 label: 'Docs',        icon: '◻' },
  { href: '/dashboard/usage',      label: 'Usage',       icon: '◑' },
  { href: '/dashboard/referral',   label: 'Referral',    icon: '◈' },
  { href: '/dashboard/contact',    label: 'Contact',     icon: '◷' },
]

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getUserOrNull()

  return (
    <div className="min-h-screen">
      {/* ── Top nav bar ─────────────────────────────── */}
      <nav className="sticky top-0 z-20 nav-glass">
        {/* Thin ember accent line at top */}
        <div
          className="h-[2px] w-full"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(255,107,53,0.6) 30%, rgba(240,200,125,0.5) 60%, transparent 100%)',
          }}
        />
        <div className="max-w-[1400px] mx-auto px-5 py-2.5 flex items-center gap-4">

          {/* Brand */}
          <Link href="/dashboard" className="group flex items-center gap-2.5 shrink-0 mr-2">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center font-display text-xl font-bold shadow-glow transition-all duration-300 group-hover:scale-105"
              style={{
                background: 'linear-gradient(135deg, #ff8c55 0%, #c8763d 50%, #f0c87d 100%)',
                color: '#07060a',
              }}
            >
              Α
            </div>
            <div className="hidden sm:block">
              <div className="text-ivory font-semibold tracking-tight leading-none text-[15px]">Achilles</div>
              <div className="text-[9px] text-ivory/35 font-mono tracking-[0.18em] leading-none mt-0.5 uppercase">Council · AI</div>
            </div>
          </Link>

          {/* Nav links — scrollable on small screens */}
          <div className="flex items-center gap-0.5 overflow-x-auto flex-1 scrollbar-hide">
            {NAV_LINKS.map(({ href, label, highlight }) => (
              <Tab key={href} href={href} highlight={highlight}>{label}</Tab>
            ))}
          </div>

          {/* User area */}
          <div className="flex items-center gap-3 shrink-0 pl-2 border-l border-border/40">
            {user?.email && (
              <span className="hidden lg:block text-[11px] font-mono text-ivory/40 truncate max-w-[160px]">
                {user.email}
              </span>
            )}
            <LogoutButton />
          </div>
        </div>
      </nav>

      {/* ── Page content ────────────────────────────── */}
      <main className="max-w-[1400px] mx-auto px-5 py-6">{children}</main>
    </div>
  )
}

function Tab({
  href,
  children,
  highlight,
}: {
  href: string
  children: React.ReactNode
  highlight?: boolean
}) {
  return (
    <Link
      href={href}
      className={[
        'px-3 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap transition-all duration-150',
        highlight
          ? 'text-gold bg-gradient-to-b from-bronze/12 to-transparent border border-bronze/28 hover:border-bronze/55 hover:text-ivory'
          : 'text-ivory/55 hover:text-ivory hover:bg-white/[0.04] border border-transparent hover:border-border/50',
      ].join(' ')}
    >
      {children}
    </Link>
  )
}

function LogoutButton() {
  return (
    <form action="/api/auth/logout" method="post">
      <button
        className="text-[12px] font-mono uppercase tracking-wider text-ivory/40 hover:text-ivory/80 transition px-2.5 py-1.5 rounded-md hover:bg-white/[0.04] border border-transparent hover:border-border/50"
        type="submit"
      >
        Sign out
      </button>
    </form>
  )
}
