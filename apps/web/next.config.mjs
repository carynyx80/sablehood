import createMDX from "@next/mdx";
import remarkGfm from "remark-gfm";
import { fileURLToPath } from "node:url";

const isDev = process.env.NODE_ENV !== "production";

// The configured RPC and api endpoints are always reachable, whatever their scheme (a local node in e2e builds).
const rpcOrigins = [process.env.NEXT_PUBLIC_RPC_PRIMARY, process.env.NEXT_PUBLIC_RPC_SECONDARY, process.env.NEXT_PUBLIC_API_URL]
  .map((u) => {
    try {
      return u && u.trim() ? new URL(u.trim()).origin : null;
    } catch {
      return null;
    }
  })
  .filter((o) => o && !o.startsWith("https:"));

// Content-Security-Policy. No 'unsafe-eval' in production. Scripts allow 'unsafe-inline' because the
// App Router streams inline bootstrap scripts on statically rendered pages (a nonce would force every
// page to render dynamically). connect-src is open to https/wss because the RPC endpoints, the
// optional status API and WalletConnect relays are configured per deployment.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https: wss:" + (isDev ? " ws: http://localhost:* http://127.0.0.1:*" : "") + rpcOrigins.map((o) => ` ${o}`).join(""),
  "worker-src 'self' blob:",
  "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  pageExtensions: ["ts", "tsx", "mdx"],
  // NEXT_DIST_DIR lets the local perps and bridge e2e builds live next to the regular one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@sablehood/config", "@sablehood/abi", "@sablehood/reserves"],
  experimental: { optimizePackageImports: ["motion", "viem"] },
  webpack(config) {
    // Optional peer deps of wallet SDKs that are not used in the browser build.
    config.externals.push("pino-pretty", "lokijs", "encoding");
    // A wallet SDK resolves an optional module with a dynamic expression; it is not used here.
    config.ignoreWarnings = [...(config.ignoreWarnings ?? []), { module: /@base-org[\\/]account/ }];
    config.resolve.fallback = { ...config.resolve.fallback, "@react-native-async-storage/async-storage": false };
    return config;
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

const withMDX = createMDX({ options: { remarkPlugins: [remarkGfm] } });
export default withMDX(nextConfig);
