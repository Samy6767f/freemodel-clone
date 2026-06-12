import Link from 'next/link'

export const metadata = {
  title: 'See you soon — Achilles',
  description: 'You have been signed out.',
}

export default function GoodbyePage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-6 relative">
      <div className="absolute inset-0 grid-bg pointer-events-none" aria-hidden />
      <div className="relative max-w-md w-full text-center space-y-7">
        <div className="flex justify-center">
          <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-accent via-bronze to-gold flex items-center justify-center font-display text-bg text-3xl font-bold shadow-glow">
            Α
          </div>
        </div>
        <div>
          <div className="eyebrow mb-2">signed out</div>
          <h1 className="display text-5xl">
            The council <span className="italic text-gold">rests</span>.
          </h1>
        </div>
        <p className="text-ivory/55">
          Your keys, balance and usage are safe.
          The arena reopens whenever you do.
        </p>
        <div className="flex gap-3 justify-center pt-2">
          <Link href="/login" className="btn btn-primary">Sign back in</Link>
          <Link href="/" className="btn btn-secondary">Home</Link>
        </div>
      </div>
    </main>
  )
}
