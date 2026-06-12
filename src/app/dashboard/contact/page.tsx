import { requireUser } from '@/lib/auth'
import ContactClient from './ContactClient'

export default async function ContactPage() {
  const user = await requireUser()
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Contact support</h1>
      <div className="card">
        <p className="text-sm text-zinc-400 mb-3">
          Send a message to admin. We reply by email at <span className="font-mono">{user.email}</span>.
        </p>
        <ContactClient />
      </div>
    </div>
  )
}
