// Keepers service: one hot EOA (KEEPER_PRIVATE_KEY). Every KEEPER_POLL_MS: read new SablePerps events,
// execute orders whose oracle round is fresh, scan liquidations once per new block, poke funding per market
// every KEEPER_FUNDING_INTERVAL_SEC, and write oracle status transitions (market hours, breakers).
import type { Abi, Address } from "viem";
import { loadDeployments } from "@sablehood/abi/node";
import { addressOf, SableOracleAbi } from "@sablehood/abi";
import { createLogger, createRpcClient, errorMessage, loadEnvOrExit, startHealthServer, writeHeartbeat } from "@sablehood/indexer/kit";
import { openPostgres, pingDb } from "@sablehood/indexer/db";
import { TxSender, viemTxChain } from "@sablehood/relayer/tx";
import { KeepersEnv } from "./env";
import { Keeper } from "./keeper";
import { encodeUpdatePrice, viemKeeperReads } from "./chain";
import { decodePerpsLogs, ORDER_REQUESTED_TOPIC, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, PERPS_ABI_SOURCE, perpsErrorsAbi } from "./perps-adapter";

const SERVICE = "keepers";
const sleep = (ms: number, s: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); s.addEventListener("abort", () => (clearTimeout(t), r()), { once: true }); });

async function main() {
  const env = loadEnvOrExit(SERVICE, KeepersEnv);
  const log = createLogger(SERVICE);
  const rpcUrls = [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL].filter((u): u is string => !!u);
  const client = createRpcClient(env.CHAIN_ID, rpcUrls)!;
  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const perps = addressOf(deployments, "SablePerps");
  const oracle = addressOf(deployments, "SableOracle");
  const riskConfig = addressOf(deployments, "SableRiskConfig");

  const txChain = viemTxChain({
    chainId: env.CHAIN_ID,
    rpcUrls,
    privateKey: env.KEEPER_PRIVATE_KEY,
    client,
    errorsAbi: [...SableOracleAbi, ...perpsErrorsAbi].filter((x) => (x as { type: string }).type === "error") as Abi,
  });
  const sender = new TxSender({ chain: txChain, maxFeeGwei: env.KEEPER_MAX_FEE_GWEI, minBalanceWei: env.KEEPER_MIN_BALANCE_WEI, ratePerMinute: env.KEEPER_RATE_PER_MIN, log });
  const keeper = new Keeper({
    reads: viemKeeperReads({ client, perps, oracle, riskConfig, txChain }),
    sender,
    targets: { perps, oracle: oracle && riskConfig ? oracle : null, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, encodeUpdatePrice },
    fundingIntervalSec: env.KEEPER_FUNDING_INTERVAL_SEC,
    liqBandBps: env.KEEPER_LIQ_BAND_BPS,
  });
  const db = env.DATABASE_URL ? openPostgres(env.DATABASE_URL) : null;

  let cursor: bigint | null = env.KEEPER_START_BLOCK !== undefined ? BigInt(env.KEEPER_START_BLOCK) : deployments?.contracts.SablePerps ? BigInt(deployments.contracts.SablePerps.block) : null;
  let lastScanBlock = -1n;
  let balance: bigint | null = null;
  let lastError: string | null = null;

  const status = async () => ({
    service: SERVICE,
    chainId: env.CHAIN_ID,
    contracts: deployments ? "deployed" : "not-deployed",
    perps: perps ? { abi: PERPS_ABI_SOURCE, eventsSyncedTo: cursor === null ? null : (cursor - 1n).toString() } : "not-deployed",
    oracle: oracle ? "deployed" : "not-deployed",
    keeperBalanceWei: balance?.toString() ?? null,
    lastExecutionLatencySec: keeper.metrics.lastExecutionLatencySec,
    queueDepth: keeper.queueDepth,
    keeper: keeper.status(),
    sender: sender.status(),
    lastError,
    db: db ? await pingDb(db.db) : { ok: false, error: "DATABASE_URL not set (heartbeat disabled)" },
  });
  await startHealthServer({ service: SERVICE, port: env.PORT, log, status });
  log.info("started", { deployed: !!deployments, perps: !!perps, oracle: !!oracle, signer: sender.address });

  const syncEvents = async (head: bigint) => {
    if (!perps || cursor === null) return;
    let from: bigint = cursor;
    while (from <= head) {
      const end: bigint = from + BigInt(env.KEEPER_LOG_RANGE) - 1n;
      const to: bigint = end < head ? end : head;
      const logs = await client.getLogs({ address: perps as Address, fromBlock: from, toBlock: to });
      // requestTime of an order = timestamp of the block that holds its OrderRequested log
      const times = new Map<bigint, bigint>();
      for (const l of logs) {
        if (l.topics[0] !== ORDER_REQUESTED_TOPIC || times.has(l.blockNumber)) continue;
        times.set(l.blockNumber, (await client.getBlock({ blockNumber: l.blockNumber })).timestamp);
      }
      keeper.ingest(decodePerpsLogs(logs, (b) => times.get(b)!));
      from = to + 1n;
      cursor = from;
    }
  };

  const ac = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ac.abort());
  let lastHeartbeat = 0;
  while (!ac.signal.aborted) {
    try {
      if (deployments) {
        await sender.poll();
        const head = await client.getBlockNumber();
        await syncEvents(head);
        await keeper.executeOrders();
        if (head > lastScanBlock) {
          await keeper.scanLiquidations();
          lastScanBlock = head;
        }
        await keeper.pokeFunding();
        await keeper.marketHours();
      }
      balance = await sender.checkBalance().catch(() => balance);
      lastError = null;
    } catch (e) {
      lastError = errorMessage(e);
      log.warn("keeper pass failed", { err: lastError });
    }
    if (db && Date.now() - lastHeartbeat > 30_000) {
      lastHeartbeat = Date.now();
      await writeHeartbeat(db.db, SERVICE, await status()).catch((e) => log.warn("heartbeat failed", { err: errorMessage(e) }));
    }
    await sleep(env.KEEPER_POLL_MS, ac.signal);
  }
  await db?.close();
}

main().catch((e) => {
  process.stderr.write(`${SERVICE}: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
