// Indexer service. Commands: `run` (default), `migrate`, `reindex`.
import { loadDeployments } from "@sablehood/abi/node";
import { firstDeployBlock } from "@sablehood/abi";
import { createLogger, createRpcClient, loadEnvOrExit, startHealthServer, writeHeartbeat, errorMessage } from "./kit/index";
import { IndexerEnv } from "./env";
import { migrateDb, openPostgres, pingDb } from "./db";
import { PgStore } from "./pg-store";
import { IndexerEngine, sleep } from "./engine";
import { viemChainSource } from "./chain";
import { indexedContracts } from "./contracts";

const SERVICE = "indexer";

async function main() {
  const cmd = process.argv[2] ?? "run";
  const env = loadEnvOrExit(SERVICE, IndexerEnv);
  const log = createLogger(SERVICE);
  const handle = openPostgres(env.DATABASE_URL);

  if (cmd === "migrate") {
    await migrateDb(handle);
    log.info("migrations applied");
    await handle.close();
    return;
  }

  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const { contracts, pending } = indexedContracts(deployments);
  const startBlock = env.START_BLOCK ?? firstDeployBlock(deployments) ?? 0;
  const client = createRpcClient(env.CHAIN_ID, [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL])!;
  const engine = new IndexerEngine({
    chainId: env.CHAIN_ID,
    store: new PgStore(handle.db),
    chain: viemChainSource(client),
    contracts,
    startBlock,
    batchSize: env.INDEXER_BATCH_SIZE,
    log,
  });

  await migrateDb(handle);
  if (cmd === "reindex") {
    await engine.reindex();
    await handle.close();
    return;
  }
  if (cmd !== "run") {
    process.stderr.write(`unknown command ${cmd}; use run | migrate | reindex\n`);
    process.exit(2);
  }

  const status = async () => ({
    service: SERVICE,
    chainId: env.CHAIN_ID,
    contracts: deployments ? "deployed" : "not-deployed",
    indexed: contracts.map((c) => c.name),
    pendingAbis: pending,
    startBlock,
    provisionalWindow: engine.window,
    db: await pingDb(handle.db),
    ...engine.stats,
  });
  await startHealthServer({ service: SERVICE, port: env.PORT, log, status });
  log.info("started", { contracts: contracts.length, pendingAbis: pending, startBlock, deployed: !!deployments });

  const ac = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ac.abort());
  const beat = async () => {
    while (!ac.signal.aborted) {
      try {
        await writeHeartbeat(handle.db, SERVICE, await status());
      } catch (e) {
        log.warn("heartbeat failed", { err: errorMessage(e) });
      }
      await sleep(30_000, ac.signal);
    }
  };
  if (contracts.length === 0) {
    log.warn("no deployed contracts for this chain: indexer idle", { chainId: env.CHAIN_ID });
    await beat();
  } else {
    await Promise.all([engine.run(ac.signal), beat()]);
  }
  await handle.close();
}

main().catch((e) => {
  process.stderr.write(`indexer: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
