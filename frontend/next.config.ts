import type { NextConfig } from "next";

// NEXT_PUBLIC_* values are inlined at build time. An empty value would make the
// browser call the Vercel domain itself (relative URLs), so fail the Vercel
// build instead of shipping a broken app. Request paths already start with
// /api, so the value must be the backend origin only.
if (process.env.VERCEL === "1") {
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
  if (!/^https:\/\/[^/]+$/.test(apiBase)) {
    throw new Error(
      "NEXT_PUBLIC_API_BASE_URL must be set to the backend origin, e.g. " +
        "https://<service>.up.railway.app (https, no trailing slash, no /api).",
    );
  }
}

const FLASK_ORIGIN =
  process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:5000";

const nextConfig: NextConfig = {
  /* config options here */
  // cacheComponents and partialPrefetching are experimental Next.js 16 flags
  // that conflict with the `dynamic` route segment config used on cookie-reading
  // Server Component pages. Disabled so standard Next.js dynamic rendering works.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },

  // Proxy /api/* to Flask in development so browser requests stay same-origin
  // (localhost:3000). This allows HttpOnly cookies with SameSite=Lax to be
  // sent on cross-origin POST requests (e.g. /api/auth/refresh) without
  // requiring SameSite=None;Secure, which breaks on plain HTTP.
  // In production (Vercel), NEXT_PUBLIC_API_BASE_URL points directly to the
  // Railway backend and SameSite=None;Secure is used instead.
  async rewrites() {
    if (process.env.VERCEL === "1") return [];
    return [
      {
        source: "/api/:path*",
        destination: `${FLASK_ORIGIN}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
