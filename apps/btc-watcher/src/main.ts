// btc-watcher service.
// Commands: `run` (default), `register-script <account> <index>` (one-off operator registration).
import { loadDeployments } from "@sablehold/abi/node";
import { addressOf, BtcHeaderRelayAbi, DepositRegistryAbi } from "@sablehold/abi";
import { deriveDepositAddress } from "@sablehold/btc";
import { encodeFunctionData, getAddress, type Abi } from "viem";
import { createLogger, createRpcClient, errorMessage, loadEnvOrExit, startHealthServer, writeHeartbeat } from "@sablehold/indexer/kit";
import { openPostgres, pingDb } from "@sablehold/indexer/db";
import { TxSender, viemTxChain } from "@sablehold/relayer/tx";
import { CORE_CHAIN, WatcherEnv } from "./env";
import { BitcoinCoreSource } from "./sources/core";
import { EsploraSource } from "./sources/esplora";
import { checkSources, registerScripts, trackDeposits, trackHeaders, trackPayouts, type WatcherCtx } from "./jobs";

const SERVICE = "btc-watcher";
const sleep = (ms: number, s: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); s.addEventListener("abort", () => (clearTimeout(t), r()), { once: true }); });

async function main() {
  const env = loadEnvOrExit(SERVICE, WatcherEnv);
  const log = createLogger(SERVICE);
  const rpcUrls = [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL].filter((u): u is string => !!u);
  const client = createRpcClient(env.CHAIN_ID, rpcUrls)!;
  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const relay = addressOf(deployments, "BtcHeaderRelay");
  const registry = addressOf(deployments, "DepositRegistry");
  const core = new BitcoinCoreSource({ url: env.BITCOIN_RPC_URL, user: env.BITCOIN_RPC_USER, password: env.BITCOIN_RPC_PASSWORD });
  const second = new EsploraSource(env.BTC_SECOND_SOURCE_URL);
  const handle = openPostgres(env.DATABASE_URL);

  try {
    const chain = await core.chainName();
    if (chain !== CORE_CHAIN[env.BTC_NETWORK]) {
      process.stderr.write(`${SERVICE}: Bitcoin Core reports chain "${chain}" but BTC_NETWORK=${env.BTC_NETWORK}\n`);
      process.exit(1);
    }
  } catch (e) {
    log.warn("Bitcoin Core unreachable at boot; will keep retrying", { err: errorMessage(e) });
  }

  const sender = env.OPERATOR_PRIVATE_KEY
    ? new TxSender({
        chain: viemTxChain({ chainId: env.CHAIN_ID, rpcUrls, privateKey: env.OPERATOR_PRIVATE_KEY, client, errorsAbi: DepositRegistryAbi.filter((x) => x.type === "error") as Abi }),
        maxFeeGwei: env.OPERATOR_MAX_FEE_GWEI,
        minBalanceWei: env.OPERATOR_MIN_BALANCE_WEI,
        ratePerMinute: 30,
        log,
      })
    : null;

  if (process.argv[2] === "register-script") {
    const [account, index] = process.argv.slice(3);
    if (!sender || !registry || !account || index === undefined) {
      process.stderr.write("usage: register-script <account> <index>  (needs OPERATOR_PRIVATE_KEY, CUSTODY_XPUBS and a deployed DepositRegistry)\n");
      process.exit(2);
    }
    const d = deriveDepositAddress(env.CUSTODY_XPUBS!, Number(index), env.BTC_NETWORK);
    const r = await sender.submit({ to: registry, data: encodeFunctionData({ abi: DepositRegistryAbi, functionName: "registerScript", args: [getAddress(account), Number(index), `0x${d.scriptHash}`] }), label: "registerScript" });
    process.stdout.write(JSON.stringify({ result: r.status, scriptHash: `0x${d.scriptHash}`, ...(r.status === "sent" ? { txHash: r.hash } : r) }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
    await handle.close();
    return;
  }

  const ctx: WatcherCtx = {
    db: handle.db, core, second, chainId: env.CHAIN_ID, log,
    relayHeight: async () => (relay ? Number(await client.readContract({ address: relay, abi: BtcHeaderRelayAbi, functionName: "bestHeight" })) : null),
    maxHeadersPerPass: env.WATCH_MAX_HEADERS_PER_PASS,
    scriptsPerPass: env.WATCH_SCRIPTS_PER_PASS,
  };
  const jobs: Record<string, { last: string | null; at: string; error: string | null }> = {};
  let sources: Awaited<ReturnType<typeof checkSources>> | null = null;
  const status = async () => ({
    service: SERVICE,
    btcNetwork: env.BTC_NETWORK,
    contracts: deployments ? "deployed" : "not-deployed",
    sources: sources ? { coreHeight: sources.core?.height ?? null, secondHeight: sources.second?.height ?? null, agree: sources.agree } : null,
    alert: sources && !sources.agree ? "Bitcoin sources disagree or are unreachable: no proofs are produced" : null,
    operator: sender ? sender.status() : null,
    db: await pingDb(handle.db),
    jobs,
  });
  await startHealthServer({ service: SERVICE, port: env.PORT, log, status });
  log.info("started", { network: env.BTC_NETWORK, deployed: !!deployments, operator: !!sender });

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
  const depositCursor = { offset: 0 };
  while (!ac.signal.aborted) {
    await run("sources", async () => (sources = await checkSources(ctx)).agree);
    if (sources) {
      const tips = sources;
      await run("headers", () => trackHeaders(ctx, tips));
    }
    if (deployments) {
      if (sender && registry && env.CUSTODY_XPUBS) {
        await run("registerScripts", () => registerScripts({ ...ctx, client, registry, sender, xpubs: env.CUSTODY_XPUBS!, network: env.BTC_NETWORK }));
        await run("operatorPoll", () => sender.poll().then((r) => `mined ${r.mined.length}`));
      }
      await run("deposits", () => trackDeposits(ctx, depositCursor));
      await run("payouts", () => trackPayouts(ctx));
    }
    try {
      await writeHeartbeat(handle.db, SERVICE, await status());
    } catch (e) {
      log.warn("heartbeat failed", { err: errorMessage(e) });
    }
    await sleep(env.WATCH_POLL_MS, ac.signal);
  }
  await handle.close();
}

main().catch((e) => {
  process.stderr.write(`${SERVICE}: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
