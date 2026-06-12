import Link from 'next/link'
import { getUserOrNull } from '@/lib/auth'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getUserOrNull()
  return (
    <div className="min-h-screen">
      <nav className="border-b border-border bg-bg/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Link href="/dashboard" className="group flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-lg font-bold shadow-glow">
                Α
              </div>
              <div>
                <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
                <div className="text-[10px] text-ivory/40 font-mono tracking-[0.15em] leading-none mt-0.5">COUNCIL · AI</div>
              </div>
            </Link>
            <div className="hidden md:flex items-center gap-1 text-sm">
              <Tab href="/dashboard">Overview</Tab>
              <Tab href="/dashboard/playground" highlight>Playground</Tab>
              <Tab href="/plans">Plans</Tab>
              <Tab href="/dashboard/keys">API Keys</Tab>
              <Tab href="/docs">Docs</Tab>
              <Tab href="/dashboard/usage">Usage</Tab>
              <Tab href="/dashboard/referral">Referral</Tab>
              <Tab href="/dashboard/contact">Contact</Tab>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-zinc-400">{user?.email}</span>
            <LogoutButton />
          </div>
        </div>
      </nav>
      <main className="max-w-6xl mx-auto px-6 py-8">{children}</main>
    </div>
  )
}

function Tab({ href, children, highlight }: { href: string; children: React.ReactNode; highlight?: boolean }) {
  return (
    <Link
      href={href}
      className={`px-3 py-1.5 rounded-md text-sm transition ${
        highlight
          ? 'text-gold hover:text-ivory bg-gradient-to-b from-bronze/10 to-transparent border border-bronze/30 hover:border-bronze/60'
          : 'text-ivory/60 hover:text-ivory hover:bg-panel2'
      }`}>
      {children}
    </Link>
  )
}

function LogoutButton() {
  // Server-rendered logout link is fine for now — App Router supports forms with actions,
  // but a plain anchor to /api/auth/logout posted via form would be a "use client" detour.
  return (
    <form action="/api/auth/logout" method="post">
      <button className="btn btn-ghost" type="submit">Sign out</button>
    </form>
  )
}
