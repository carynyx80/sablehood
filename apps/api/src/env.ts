import { z } from "zod";
import { chainId, httpUrl, opt, port, positiveInt, postgresUrl, req, withDefault } from "@sablehold/indexer/kit";

const origins = z
  .string()
  .trim()
  .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
  .refine((xs) => xs.length > 0 && xs.every((x) => /^https?:\/\/[^/\s]+$/.test(x)), "must be a comma-separated list of origins like https://app.example (no path)");

/**
 * Only CHAIN_ID and CORS_ORIGIN are required to boot. Everything else switches routes on:
 * - DATABASE_URL: every data route (accounts, bridge, reserves, markets, positions, pool) and service heartbeats on /v1/status
 * - RPC_ARCHIVE_URL / RPC_FALLBACK_URL: RPC health, bridge health reads, hot-wallet balances, spot quotes
 * - DEPLOYMENTS_JSON (or deployments/<chainId>.json): contracts; without it data routes answer 503 not-deployed
 * - BITCOIN_RPC_* / BTC_SECOND_SOURCE_URL: Bitcoin source health on /v1/status
 * - BTC_API_BASE: GET /v1/scan/btc/:address
 * - RELAYER_URL: POST /v1/relay/cancel (forwarded to the relayer's POST /relay/cancel)
 */
export const ApiEnv = z.object({
  CHAIN_ID: req(chainId),
  CORS_ORIGIN: req(origins),
  RATE_LIMIT_PER_MIN: withDefault(positiveInt(100_000), "120"),
  BTC_API_BASE: opt(httpUrl),
  BTC_NETWORK: withDefault(z.enum(["mainnet", "testnet", "signet", "regtest"]), "mainnet"),
  DATABASE_URL: opt(postgresUrl),
  RPC_ARCHIVE_URL: opt(httpUrl),
  RPC_FALLBACK_URL: opt(httpUrl),
  DEPLOYMENTS_JSON: opt(z.string()),
  BITCOIN_RPC_URL: opt(httpUrl),
  BITCOIN_RPC_USER: opt(z.string()),
  BITCOIN_RPC_PASSWORD: opt(z.string()),
  BTC_SECOND_SOURCE_URL: opt(httpUrl),
  RELAYER_URL: opt(httpUrl),
  PORT: withDefault(port, "8080"),
});
export type ApiEnv = z.infer<typeof ApiEnv>;
