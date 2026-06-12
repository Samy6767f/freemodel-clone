/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // We don't use Server Actions for uploads (we POST to /api/billing/upi as
  // JSON), so this is just future-proofing. Vercel's hard cap is ~4.5 MB on
  // serverless functions regardless.
  experimental: {
    serverActions: { bodySizeLimit: '3.5mb' },
  },
  // The proxy route streams responses; ensure no edge runtime caching interferes.
  async headers() {
    return [
      {
        source: '/v1/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate' },
        ],
      },
    ]
  },
}

export default nextConfig
