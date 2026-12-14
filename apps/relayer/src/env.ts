import { z } from "zod";
import { chainId, gwei, httpUrl, opt, port, positiveInt, postgresUrl, privateKey, req, wei, withDefault } from "@sablehold/indexer/kit";

// Required: CHAIN_ID, RPC_ARCHIVE_URL, RELAYER_PRIVATE_KEY, RELAY_MAX_FEE_GWEI, RELAY_MIN_BALANCE_WEI.
// DATABASE_URL is needed for the header / deposit / payout / mintQueued jobs (their inputs come from the
// btc-watcher and the indexer); without it only the cancelExit intake runs.
export const RelayerEnv = z.object({
  CHAIN_ID: req(chainId),
  RPC_ARCHIVE_URL: req(httpUrl),
  RPC_FALLBACK_URL: opt(httpUrl),
  DATABASE_URL: opt(postgresUrl),
  DEPLOYMENTS_JSON: opt(z.string()),
  RELAYER_PRIVATE_KEY: req(privateKey),
  RELAY_MAX_FEE_GWEI: req(gwei),
  RELAY_MIN_BALANCE_WEI: req(wei),
  PORT: withDefault(port, "8080"),
  RELAY_RATE_PER_MIN: withDefault(positiveInt(600), "30"),
  RELAY_CANCEL_PER_ACCOUNT_PER_HOUR: withDefault(positiveInt(1000), "6"),
  RELAY_HEADER_BATCH: withDefault(positiveInt(200), "20"),
  RELAY_POLL_MS: withDefault(positiveInt(3_600_000), "15000"),
});
export type RelayerEnv = z.infer<typeof RelayerEnv>;
