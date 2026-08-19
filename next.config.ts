import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The order page must be interactive fast on 4G; keep the client bundle lean.
  experimental: { optimizePackageImports: [] },
};

export default nextConfig;
