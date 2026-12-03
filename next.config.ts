import type { NextConfig } from "next";

// Agent consent pages must never be framed (clickjacking protection).
const CONSENT_PAGE_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  async headers() {
    return [
      { source: "/oauth/authorize", headers: CONSENT_PAGE_HEADERS },
      { source: "/device", headers: CONSENT_PAGE_HEADERS },
    ];
  },
};

export default nextConfig;
