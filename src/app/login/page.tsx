import { headers } from 'next/headers'
import { env, features } from '@/lib/env'
import LoginClient from './LoginClient'

export const metadata = {
  title: 'Sign in — Achilles',
  description: 'Enter the arena.',
}

export default function LoginPage() {
  // headers() forces Next to treat this as dynamic so reCAPTCHA always
  // sees fresh requests.
  headers()
  return (
    <LoginClient
      recaptchaSiteKey={env.recaptchaSiteKey || null}
      recaptchaEnabled={features.recaptcha}
    />
  )
}
