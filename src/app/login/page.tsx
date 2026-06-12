import { headers } from 'next/headers'
import LoginClient from './LoginClient'

export const metadata = {
  title: 'Sign in — Achilles',
  description: 'Enter the arena.',
}

export default function LoginPage() {
  // headers() forces Next to treat this as dynamic
  headers()
  return <LoginClient />
}
