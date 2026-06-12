// Tiny zod-flavored helpers for input validation in API routes. Using full zod
// schemas directly is cleaner — these are just shortcuts.

import { z } from 'zod'

export const emailSchema = z.string().email().max(254).transform((s) => s.trim().toLowerCase())
export const otpCodeSchema = z.string().regex(/^\d{6}$/, '6-digit code required')
export const amountUsdSchema = z.number().positive().max(10_000)
export const apiKeyLabelSchema = z.string().min(1).max(64).optional()

export function jsonError(status: number, message: string, extra: Record<string, unknown> = {}) {
  return Response.json({ error: { type: 'invalid_request', message, ...extra } }, { status })
}

export function jsonOk<T>(data: T, init?: ResponseInit) {
  return Response.json(data, init)
}
