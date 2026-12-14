import { z } from "zod";
import { risk } from "@sablehold/config";
import { chainId, gwei, httpUrl, opt, port, positiveInt, postgresUrl, privateKey, req, wei, withDefault } from "@sablehold/indexer/kit";

// Required: BITCOIN_RPC_URL, BTC_SECOND_SOURCE_URL, RESERVES_ATTESTER_KEY, DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL.
export const ReservesEnv = z.object({
  BITCOIN_RPC_URL: req(httpUrl),
  BITCOIN_RPC_USER: opt(z.string()),
  BITCOIN_RPC_PASSWORD: opt(z.string()),
  BTC_SECOND_SOURCE_URL: req(httpUrl),
  RESERVES_ATTESTER_KEY: req(privateKey),
  DATABASE_URL: req(postgresUrl),
  CHAIN_ID: req(chainId),
  RPC_ARCHIVE_URL: req(httpUrl),
  RPC_FALLBACK_URL: opt(httpUrl),
  DEPLOYMENTS_JSON: opt(z.string()),
  RESERVES_INTERVAL_SEC: withDefault(positiveInt(86_400), String(risk.bridge.reservesIntervalSec)),
  RESERVES_MAX_FEE_GWEI: withDefault(gwei, "1"),
  RESERVES_MIN_BALANCE_WEI: withDefault(wei, "0"),
  PORT: withDefault(port, "8080"),
});
export type ReservesEnv = z.infer<typeof ReservesEnv>;
