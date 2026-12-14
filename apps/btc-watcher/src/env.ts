import { z } from "zod";
import { chainId, gwei, httpUrl, opt, port, positiveInt, postgresUrl, privateKey, req, wei, withDefault } from "@sablehold/indexer/kit";

// Required: BITCOIN_RPC_URL, BTC_SECOND_SOURCE_URL, DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL.
// OPERATOR_PRIVATE_KEY (registers deposit scripts only; it cannot move BTC or mint) needs CUSTODY_XPUBS.
export const WatcherEnv = z
  .object({
    BITCOIN_RPC_URL: req(httpUrl),
    BITCOIN_RPC_USER: opt(z.string()),
    BITCOIN_RPC_PASSWORD: opt(z.string()),
    BTC_SECOND_SOURCE_URL: req(httpUrl),
    BTC_NETWORK: withDefault(z.enum(["mainnet", "testnet", "signet", "regtest"]), "mainnet"),
    DATABASE_URL: req(postgresUrl),
    CHAIN_ID: req(chainId),
    RPC_ARCHIVE_URL: req(httpUrl),
    RPC_FALLBACK_URL: opt(httpUrl),
    DEPLOYMENTS_JSON: opt(z.string()),
    OPERATOR_PRIVATE_KEY: opt(privateKey),
    /** the three custodian xpubs (public), comma-separated, as published on /reserves */
    CUSTODY_XPUBS: opt(z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))),
    OPERATOR_MAX_FEE_GWEI: withDefault(gwei, "1"),
    OPERATOR_MIN_BALANCE_WEI: withDefault(wei, "0"),
    WATCH_POLL_MS: withDefault(positiveInt(3_600_000), "30000"),
    WATCH_MAX_HEADERS_PER_PASS: withDefault(positiveInt(5000), "200"),
    WATCH_SCRIPTS_PER_PASS: withDefault(positiveInt(10_000), "100"),
    PORT: withDefault(port, "8080"),
  })
  .superRefine((e, ctx) => {
    if (e.OPERATOR_PRIVATE_KEY && (!e.CUSTODY_XPUBS || e.CUSTODY_XPUBS.length !== 3)) {
      ctx.addIssue({ code: "custom", path: ["CUSTODY_XPUBS"], message: "exactly three comma-separated xpubs are required when OPERATOR_PRIVATE_KEY is set" });
    }
    if (e.CUSTODY_XPUBS?.some((x) => /^[xt]prv/.test(x))) {
      ctx.addIssue({ code: "custom", path: ["CUSTODY_XPUBS"], message: "extended PRIVATE keys are refused: only xpubs belong here" });
    }
  });
export type WatcherEnv = z.infer<typeof WatcherEnv>;

/** Bitcoin Core `getblockchaininfo.chain` for each BTC_NETWORK value. */
export const CORE_CHAIN: Record<string, string> = { mainnet: "main", testnet: "test", signet: "signet", regtest: "regtest" };
