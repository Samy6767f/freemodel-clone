// GET /api/image/[id]
// Serves a generated image from the in-process cache produced by imageGen.ts.
// The council injects the URL /api/image/<id> into the conversation as markdown;
// the browser fetches this route to display the actual image bytes.

import { NextRequest } from 'next/server'
import { getCachedImage } from '@/lib/imageGen'

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const { id } = params
  if (!id || !/^[0-9a-f]{24}$/.test(id)) {
    return new Response('invalid id', { status: 400 })
  }

  const cached = getCachedImage(id)
  if (!cached) {
    return new Response('image not found or expired', { status: 404 })
  }

  return new Response(new Uint8Array(cached.data), {
    status: 200,
    headers: {
      'Content-Type': cached.mime,
      'Content-Length': String(cached.data.byteLength),
      // Cache in the browser for 30 min (matches the in-process TTL).
      'Cache-Control': 'public, max-age=1800, immutable',
    },
  })
}

export const runtime = 'nodejs'
