// api service. Boots with only CHAIN_ID and CORS_ORIGIN; every other dependency is optional and its
// absence is reported honestly (see env.ts for which variable enables which route).
import { loadDeployments } from "@sablehood/abi/node";
import { createLogger, createRpcClient, errorMessage, loadEnvOrExit, redactUrl } from "@sablehood/indexer/kit";
import { openPostgres } from "@sablehood/indexer/db";
import { BitcoinCoreSource, EsploraSource } from "@sablehood/btc-watcher/sources";
import { ApiEnv } from "./env";
import { buildApp, type RpcProbe } from "./app";
import { SPOT_VENUES } from "./config/spot";

const SERVICE = "api";

async function main() {
  const env = loadEnvOrExit(SERVICE, ApiEnv);
  const log = createLogger(SERVICE);
  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const rpcUrls = [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL].filter((u): u is string => !!u);
  const client = createRpcClient(env.CHAIN_ID, rpcUrls);
  const rpcProbes: RpcProbe[] = [];
  for (const [name, url] of [["archive", env.RPC_ARCHIVE_URL], ["fallback", env.RPC_FALLBACK_URL]] as const) {
    if (!url) continue;
    const c = createRpcClient(env.CHAIN_ID, [url])!;
    rpcProbes.push({ name, host: redactUrl(url), blockNumber: () => c.getBlockNumber({ cacheTime: 0 }) });
  }
  const db = env.DATABASE_URL ? openPostgres(env.DATABASE_URL) : null;
  const app = await buildApp({
    chainId: env.CHAIN_ID,
    corsOrigins: env.CORS_ORIGIN,
    rateLimitPerMin: env.RATE_LIMIT_PER_MIN,
    btcNetwork: env.BTC_NETWORK,
    btcApiBase: env.BTC_API_BASE ?? null,
    relayerUrl: env.RELAYER_URL ?? null,
    deployments,
    db: db?.db ?? null,
    client,
    rpcProbes,
    btc: {
      core: env.BITCOIN_RPC_URL ? new BitcoinCoreSource({ url: env.BITCOIN_RPC_URL, user: env.BITCOIN_RPC_USER, password: env.BITCOIN_RPC_PASSWORD }) : null,
      second: env.BTC_SECOND_SOURCE_URL ? new EsploraSource(env.BTC_SECOND_SOURCE_URL) : null,
    },
    venues: SPOT_VENUES[env.CHAIN_ID] ?? [],
    quoteRpc: client
      ? { call: async ({ to, data, blockNumber }) => (await client.call({ to, data, blockNumber })).data, blockNumber: () => client.getBlockNumber({ cacheTime: 0 }) }
      : null,
    fetch,
    log,
  });
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  log.info("listening", { port: env.PORT, deployed: !!deployments, db: !!db, rpc: rpcProbes.length });
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      void app.close().then(() => db?.close()).finally(() => process.exit(0));
    });
  }
}

main().catch((e) => {
  process.stderr.write(`${SERVICE}: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
