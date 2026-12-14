import type { NextConfig } from 'next';
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const monorepoRoot = fs.existsSync(path.join(cwd, 'pnpm-workspace.yaml'))
  ? cwd
  : path.resolve(cwd, '../../');
const useStandaloneOutput =
  process.env.VERCEL !== '1' || process.env.NEXT_OUTPUT_STANDALONE === 'true';

const nextConfig: NextConfig = {
  ...(useStandaloneOutput
    ? { output: 'standalone', outputFileTracingRoot: monorepoRoot }
    : {}),
  transpilePackages: ['@sdicusasa/shared'],
  serverExternalPackages: ['pg', 'cloudinary'],
  turbopack: {
    root: monorepoRoot,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
    ],
    formats: ['image/avif', 'image/webp'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, private' },
        ],
      },
      {
        source: '/api/v1/media/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
