// Cookie-backed iron-session helpers. Separate cookies for user vs admin so
// that an admin can browse the user dashboard without their admin session
// being clobbered, and vice versa.

import { getIronSession, type SessionOptions } from 'iron-session'
import { cookies } from 'next/headers'
import { env } from './env'

export type UserSession = {
  userId?: number
  email?: string
}

export type AdminSession = {
  email?: string
  loggedInAt?: number
}

function makeOpts(cookieName: string): SessionOptions {
  return {
    cookieName,
    password: env.sessionSecret,
    cookieOptions: {
      httpOnly: true,
      secure: env.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30, // 30 days
    },
  }
}

export async function getUserSession() {
  const session = await getIronSession<UserSession>(cookies(), makeOpts('fm_user'))
  return session
}

export async function getAdminSession() {
  const session = await getIronSession<AdminSession>(cookies(), makeOpts('fm_admin'))
  return session
}
