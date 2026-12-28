import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Server components query Neon Postgres directly via `pg`
  serverExternalPackages: ["pg"],
};

export default nextConfig;
