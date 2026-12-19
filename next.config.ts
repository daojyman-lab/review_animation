import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  ...(process.env.FR_DESKTOP_ROOT && {
    output: 'standalone',
    outputFileTracingRoot: process.env.FR_DESKTOP_ROOT,
    turbopack: { root: process.env.FR_DESKTOP_ROOT },
  }),
  devIndicators: false,
  experimental: { serverActions: { bodySizeLimit: '200mb' } },
};

export default nextConfig;
