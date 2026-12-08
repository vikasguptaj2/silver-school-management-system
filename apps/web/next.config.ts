import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {

  output: 'standalone',
  
  transpilePackages: ['@sdicusasa/shared'],
  turbopack: {
    root: path.resolve(process.cwd(), '../../'),
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
    formats: ['image/avif', 'image/webp'],
  },
  async rewrites() {
    const apiUrl = process.env.INTERNAL_API_URL || 'http://api:5000';
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiUrl}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
