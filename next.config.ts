import type { NextConfig } from "next";

const development = process.env.NODE_ENV === "development";
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'" + (development ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'" + (development ? " ws:" : ""),
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ") },
];

const config: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  productionBrowserSourceMaps: false,
  outputFileTracingIncludes: { "/**": ["./data/demo.csv", "./src/server/forecast-worker.mjs", "./src/core/forecast-model.mjs"] },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
