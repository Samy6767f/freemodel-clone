// Auth helpers used by both server-component pages and JSON API routes.
//
// There are two shapes:
//   • requireUser()    — for server-component pages. Calls next/navigation
//                        redirect() if not logged in; the framework returns a
//                        307 to the redirect target.
//   • requireUserApi() — for /api/* routes. Throws an AuthError so the route
//                        handler can return a clean JSON 401 (instead of an
//                        HTML redirect that fetch() would silently follow).

import { redirect } from 'next/navigation'
import { prisma } from './db'
import { env } from './env'
import { getAdminSession, getUserSession } from './session'

export class AuthError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Server-component variant: redirects on failure. */
export async function requireUser() {
  const sess = await getUserSession()
  if (!sess.userId) redirect('/login')
  const user = await prisma.user.findUnique({ where: { id: sess.userId } })
  if (!user) {
    await sess.destroy()
    redirect('/login')
  }
  if (user.isBanned) {
    await sess.destroy()
    redirect('/login?banned=1')
  }
  return user
}

/** API-route variant: throws AuthError on failure. Route handlers should
 *  wrap their work in try/catch and translate AuthError → JSON error. */
export async function requireUserApi() {
  const sess = await getUserSession()
  if (!sess.userId) throw new AuthError(401, 'Not signed in.')
  const user = await prisma.user.findUnique({ where: { id: sess.userId } })
  if (!user) {
    await sess.destroy()
    throw new AuthError(401, 'Not signed in.')
  }
  if (user.isBanned) {
    await sess.destroy()
    throw new AuthError(403, 'Account suspended.')
  }
  return user
}

/** Same but returns null instead of redirecting. Useful for marketing pages. */
export async function getUserOrNull() {
  const sess = await getUserSession()
  if (!sess.userId) return null
  const user = await prisma.user.findUnique({ where: { id: sess.userId } })
  if (!user || user.isBanned) return null
  return user
}

/** Server-component variant: redirects on failure. */
export async function requireAdmin() {
  const sess = await getAdminSession()
  if (!sess.email || sess.email.toLowerCase() !== env.adminEmail) {
    redirect('/admin/login')
  }
  const user = await prisma.user.findUnique({ where: { email: sess.email } })
  if (!user || !user.isAdmin) {
    await sess.destroy()
    redirect('/admin/login')
  }
  return user
}

/** API-route variant: throws AuthError on failure. */
export async function requireAdminApi() {
  const sess = await getAdminSession()
  if (!sess.email || sess.email.toLowerCase() !== env.adminEmail) {
    throw new AuthError(401, 'Admin not signed in.')
  }
  const user = await prisma.user.findUnique({ where: { email: sess.email } })
  if (!user || !user.isAdmin) {
    await sess.destroy()
    throw new AuthError(403, 'Not an admin.')
  }
  return user
}

/** Convert any thrown error in a route into a JSON response. */
export function errorResponse(err: unknown): Response {
  if (err instanceof AuthError) {
    return Response.json({ error: { type: 'auth_error', message: err.message } }, { status: err.status })
  }
  // eslint-disable-next-line no-console
  console.error('Unhandled route error:', err)
  return Response.json({ error: { type: 'internal_error', message: 'Internal error.' } }, { status: 500 })
}
