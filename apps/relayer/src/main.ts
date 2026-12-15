// Relayer service: one hot EOA. Jobs loop every RELAY_POLL_MS; cancelExit intake over HTTP
// (POST /relay/cancel, normally reached through the api's POST /v1/relay/cancel).
import { loadDeployments } from "@sablehood/abi/node";
import { addressOf, SableBridgeAbi, BtcHeaderRelayAbi, SablePerpsAbi, SableVaultAbi } from "@sablehood/abi";
import type { Abi } from "viem";
import { createLogger, createRpcClient, errorMessage, loadEnvOrExit, startHealthServer, writeHeartbeat } from "@sablehood/indexer/kit";
import { openPostgres, pingDb } from "@sablehood/indexer/db";
import { RelayerEnv } from "./env";
import { TxSender } from "./tx/sender";
import { viemTxChain } from "./tx/viem-chain";
import { relayCancel } from "./cancel";
import { mintQueued, proveDeposits, provePayouts, relayHeaders, type JobCtx } from "./jobs";

const SERVICE = "relayer";
const sleep = (ms: number, s: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); s.addEventListener("abort", () => (clearTimeout(t), r()), { once: true }); });

async function main() {
  const env = loadEnvOrExit(SERVICE, RelayerEnv);
  const log = createLogger(SERVICE);
  const rpcUrls = [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL].filter((u): u is string => !!u);
  const client = createRpcClient(env.CHAIN_ID, rpcUrls)!;
  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const relay = addressOf(deployments, "BtcHeaderRelay");
  const bridge = addressOf(deployments, "SableBridge");
  const targets = { vault: addressOf(deployments, "SableVault"), margin: addressOf(deployments, "SablePerps") };
  const errorsAbi = [...SableBridgeAbi, ...BtcHeaderRelayAbi, ...SableVaultAbi, ...SablePerpsAbi].filter((x) => x.type === "error") as Abi;

  const sender = new TxSender({
    chain: viemTxChain({ chainId: env.CHAIN_ID, rpcUrls, privateKey: env.RELAYER_PRIVATE_KEY, client, errorsAbi }),
    maxFeeGwei: env.RELAY_MAX_FEE_GWEI,
    minBalanceWei: env.RELAY_MIN_BALANCE_WEI,
    ratePerMinute: env.RELAY_RATE_PER_MIN,
    perKey: { capacity: env.RELAY_CANCEL_PER_ACCOUNT_PER_HOUR, perSec: env.RELAY_CANCEL_PER_ACCOUNT_PER_HOUR / 3600 },
    log,
  });
  const db = env.DATABASE_URL ? openPostgres(env.DATABASE_URL) : null;
  const jobs: Record<string, { last: string | null; at: string | null; error: string | null }> = {};

  const status = async () => ({
    service: SERVICE,
    chainId: env.CHAIN_ID,
    contracts: deployments ? "deployed" : "not-deployed",
    bridgeJobs: !!(db && relay && bridge),
    cancelTargets: { vault: !!targets.vault, margin: !!targets.margin },
    db: db ? await pingDb(db.db) : { ok: false, error: "DATABASE_URL not set" },
    sender: sender.status(),
    jobs,
  });

  await startHealthServer({
    service: SERVICE,
    port: env.PORT,
    log,
    status,
    routes: { "POST /relay/cancel": async (_req, body) => relayCancel(body, targets, deployments ? sender : null) },
  });
  try {
    await sender.checkBalance();
  } catch (e) {
    log.warn("balance check failed", { err: errorMessage(e) });
  }
  log.info("started", { signer: sender.address, deployed: !!deployments, bridgeJobs: !!(db && relay && bridge) });

  const ac = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ac.abort());
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      jobs[name] = { last: String(await fn()), at: new Date().toISOString(), error: null };
    } catch (e) {
      jobs[name] = { last: null, at: new Date().toISOString(), error: errorMessage(e) };
      log.warn("job failed", { job: name, err: e });
    }
  };
  while (!ac.signal.aborted) {
    await run("poll", () => sender.poll().then((r) => `mined ${r.mined.length}, bumped ${r.bumped.length}`));
    if (db && relay && bridge) {
      const ctx: JobCtx = { client, db: db.db, sender, chainId: env.CHAIN_ID, relay, bridge, headerBatch: env.RELAY_HEADER_BATCH, log };
      await run("headers", () => relayHeaders(ctx));
      await run("deposits", () => proveDeposits(ctx));
      await run("payouts", () => provePayouts(ctx));
      await run("mintQueued", () => mintQueued(ctx));
    }
    if (db) {
      try {
        await writeHeartbeat(db.db, SERVICE, await status());
      } catch (e) {
        log.warn("heartbeat failed", { err: errorMessage(e) });
      }
    }
    await sleep(env.RELAY_POLL_MS, ac.signal);
  }
  await db?.close();
}

main().catch((e) => {
  process.stderr.write(`relayer: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
