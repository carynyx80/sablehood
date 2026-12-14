import { z } from "zod";
import { blockNumber, chainId, gwei, httpUrl, opt, port, positiveInt, postgresUrl, privateKey, req, wei, withDefault } from "@sablehold/indexer/kit";

// Required: CHAIN_ID, RPC_ARCHIVE_URL, KEEPER_PRIVATE_KEY, KEEPER_MAX_FEE_GWEI (section 16).
// DATABASE_URL is optional: only used to publish the heartbeat that the api shows on /v1/status.
export const KeepersEnv = z.object({
  CHAIN_ID: req(chainId),
  RPC_ARCHIVE_URL: req(httpUrl),
  RPC_FALLBACK_URL: opt(httpUrl),
  DEPLOYMENTS_JSON: opt(z.string()),
  KEEPER_PRIVATE_KEY: req(privateKey),
  KEEPER_MAX_FEE_GWEI: req(gwei),
  KEEPER_MIN_BALANCE_WEI: withDefault(wei, "0"),
  DATABASE_URL: opt(postgresUrl),
  /** loop period; liquidation scan runs once per new block seen */
  KEEPER_POLL_MS: withDefault(positiveInt(600_000), "2000"),
  /** funding poke period per market (spec 7.5: hourly) */
  KEEPER_FUNDING_INTERVAL_SEC: withDefault(positiveInt(86_400), "3600"),
  /** positions whose price is within this band of their estimated liquidation price are verified on-chain */
  KEEPER_LIQ_BAND_BPS: withDefault(positiveInt(5_000), "300"),
  KEEPER_RATE_PER_MIN: withDefault(positiveInt(10_000), "120"),
  /** first block to read perps events from (default: SablePerps deployment block) */
  KEEPER_START_BLOCK: opt(blockNumber),
  KEEPER_LOG_RANGE: withDefault(positiveInt(100_000), "2000"),
  PORT: withDefault(port, "8080"),
});
export type KeepersEnv = z.infer<typeof KeepersEnv>;
