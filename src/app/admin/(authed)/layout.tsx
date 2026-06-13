import Link from 'next/link'
import { requireAdmin } from '@/lib/auth'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin()
  return (
    <div className="min-h-screen">
      <nav className="border-b border-accent/40 bg-bg/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Link href="/admin" className="group flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-gradient-to-br from-danger via-accent to-bronze flex items-center justify-center font-display text-bg text-lg font-bold shadow-glow">
                Α
              </div>
              <div>
                <div className="text-ivory font-semibold tracking-tight leading-none">Achilles</div>
                <div className="text-[10px] text-accent font-mono tracking-[0.15em] leading-none mt-0.5">ADMIN · COUNCIL</div>
              </div>
            </Link>
            <div className="hidden md:flex items-center gap-1 text-sm">
              <Tab href="/admin">Overview</Tab>
              <Tab href="/admin/users">Users</Tab>
              <Tab href="/admin/payments">Payments</Tab>
              <Tab href="/admin/support">Support</Tab>
              <Tab href="/admin/magic">Magic links</Tab>
              <Tab href="/admin/health">Health</Tab>
              <Tab href="/admin/observer">Observer</Tab>
              <Tab href="/admin/patches">Patches</Tab>
              <Tab href="/admin/skills">Skills</Tab>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-zinc-400">{admin.email}</span>
            <form action="/api/admin/logout" method="post">
              <button className="btn btn-ghost" type="submit">Sign out</button>
            </form>
          </div>
        </div>
      </nav>
      <main className="max-w-6xl mx-auto px-6 py-8">{children}</main>
    </div>
  )
}

function Tab({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="px-3 py-1.5 rounded text-zinc-400 hover:text-white hover:bg-panel">{children}</Link>
}
