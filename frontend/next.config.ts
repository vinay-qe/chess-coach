import type { NextConfig } from "next";

// Where the FastAPI backend lives, as seen from the Next.js server.
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:8000";

const AOW_CORS_HEADERS = [
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
  { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization, X-Requested-With" },
  { key: "Cache-Control", value: "public, max-age=60, must-revalidate" },
];

const AOW_JSON_HEADERS = [
  ...AOW_CORS_HEADERS,
  { key: "Content-Type", value: "application/json; charset=utf-8" },
];

const AOW_JS_HEADERS = [
  ...AOW_CORS_HEADERS,
  { key: "Content-Type", value: "application/javascript; charset=utf-8" },
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Open Agentic Web (MVP Profile 0.3): serve manifests, network JSON, runtime, and
  // action bridge cross-origin with explicit content types.
  async headers() {
    return [
      { source: "/agent-manifest.json", headers: AOW_JSON_HEADERS },
      { source: "/vyuham_coach.network.json", headers: AOW_JSON_HEADERS },
      { source: "/links.json", headers: AOW_JSON_HEADERS },
      { source: "/agent-mcp.json", headers: AOW_JSON_HEADERS },
      { source: "/.well-known/:path*", headers: AOW_JSON_HEADERS },
      { source: "/site-actions.js", headers: AOW_JS_HEADERS },
      { source: "/runtime/:path*", headers: AOW_JS_HEADERS },
      { source: "/bridge/:path*", headers: AOW_CORS_HEADERS },
    ];
  },
  // Same-origin API: the browser calls /api/v1/* and Next forwards it to the backend.
  // Avoids CORS and works when only the frontend port is reachable (e.g. remote preview).
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${BACKEND_URL}/api/v1/:path*` }];
  },
};

export default nextConfig;
