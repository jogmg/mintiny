import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async redirects() {
    return [
      // Legacy wallet-connect links open the shared dialog on the overview page.
      { source: '/connect', destination: '/?connect=1', permanent: false },
    ];
  },
};

export default nextConfig;
