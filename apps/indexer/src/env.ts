import { z } from "zod";
import { blockNumber, chainId, httpUrl, opt, port, positiveInt, postgresUrl, req, withDefault } from "./kit/env";

// Required: DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL. START_BLOCK defaults to the lowest deploy block in
// deployments/<chainId>.json. With no deployments the indexer runs idle and reports "not-deployed".
export const IndexerEnv = z.object({
  DATABASE_URL: req(postgresUrl),
  CHAIN_ID: req(chainId),
  RPC_ARCHIVE_URL: req(httpUrl),
  RPC_FALLBACK_URL: opt(httpUrl),
  START_BLOCK: opt(blockNumber),
  DEPLOYMENTS_JSON: opt(z.string()),
  PORT: withDefault(port, "8080"),
  INDEXER_BATCH_SIZE: withDefault(positiveInt(100_000), "2000"),
});
export type IndexerEnv = z.infer<typeof IndexerEnv>;
