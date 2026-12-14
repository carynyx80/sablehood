// Reserves job: every RESERVES_INTERVAL_SEC (default 600 s, risk.ts) read the confirmed UTXOs of every
// reserve script (registered deposit scripts + declared reserve scripts) from both Bitcoin sources; if they
// agree, store the list and post attest(btcHeight, blockHash, totalSats, utxoSetRoot) to ReserveLedger.
import { and, eq, isNotNull } from "drizzle-orm";
import { encodeFunctionData, type Abi } from "viem";
import { loadDeployments } from "@sablehold/abi/node";
import { addressOf, BtcHeaderRelayAbi, ReserveLedgerAbi, SableBridgeAbi } from "@sablehold/abi";
import { createLogger, createRpcClient, errorMessage, loadEnvOrExit, startHealthServer, writeHeartbeat } from "@sablehold/indexer/kit";
import { openPostgres, pingDb } from "@sablehold/indexer/db";
import { depositAddresses, reserveScripts, reserveSnapshots } from "@sablehold/indexer/schema";
import { TxSender, viemTxChain } from "@sablehold/relayer/tx";
import { BitcoinCoreSource, EsploraSource, twoSourceUtxos } from "@sablehold/btc-watcher/sources";
import { ReservesEnv } from "./env";
import { planAttestation } from "./plan";

const SERVICE = "reserves";
const sleep = (ms: number, s: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); s.addEventListener("abort", () => (clearTimeout(t), r()), { once: true }); });

async function main() {
  const env = loadEnvOrExit(SERVICE, ReservesEnv);
  const log = createLogger(SERVICE);
  const rpcUrls = [env.RPC_ARCHIVE_URL, env.RPC_FALLBACK_URL].filter((u): u is string => !!u);
  const client = createRpcClient(env.CHAIN_ID, rpcUrls)!;
  const deployments = loadDeployments(env.CHAIN_ID, { json: env.DEPLOYMENTS_JSON });
  const ledger = addressOf(deployments, "ReserveLedger");
  const relay = addressOf(deployments, "BtcHeaderRelay");
  const bridge = addressOf(deployments, "SableBridge");
  const core = new BitcoinCoreSource({ url: env.BITCOIN_RPC_URL, user: env.BITCOIN_RPC_USER, password: env.BITCOIN_RPC_PASSWORD });
  const second = new EsploraSource(env.BTC_SECOND_SOURCE_URL);
  const handle = openPostgres(env.DATABASE_URL);
  const sender = new TxSender({
    chain: viemTxChain({ chainId: env.CHAIN_ID, rpcUrls, privateKey: env.RESERVES_ATTESTER_KEY, client, errorsAbi: ReserveLedgerAbi.filter((x) => x.type === "error") as Abi }),
    maxFeeGwei: env.RESERVES_MAX_FEE_GWEI,
    minBalanceWei: env.RESERVES_MIN_BALANCE_WEI,
    ratePerMinute: 6,
    log,
  });

  let last: { at: string; result: string; error: string | null } | null = null;
  const status = async () => ({
    service: SERVICE,
    contracts: deployments ? "deployed" : "not-deployed",
    intervalSec: env.RESERVES_INTERVAL_SEC,
    last,
    alert: last?.result.startsWith("skip: sources disagree") ? "Bitcoin sources disagree: no attestation posted" : null,
    attester: sender.status(),
    db: await pingDb(handle.db),
  });
  await startHealthServer({ service: SERVICE, port: env.PORT, log, status });
  log.info("started", { deployed: !!deployments, signer: sender.address });

  const once = async (): Promise<string> => {
    if (!ledger || !relay || !bridge) return "skip: bridge contracts not deployed";
    const regs = await handle.db.select({ sh: depositAddresses.scriptHash }).from(depositAddresses).where(and(eq(depositAddresses.chainId, env.CHAIN_ID), isNotNull(depositAddresses.scriptHash)));
    const declared = await handle.db.select({ s: reserveScripts.script }).from(reserveScripts).where(eq(reserveScripts.chainId, env.CHAIN_ID));
    const scripts = [...new Set([...regs.map((r) => `0020${r.sh!.replace(/^0x/, "")}`), ...declared.map((d) => d.s.replace(/^0x/, ""))])];
    const minConf = Number(await client.readContract({ address: bridge, abi: SableBridgeAbi, functionName: "minConf" }));
    const read = await twoSourceUtxos(core, second, scripts, minConf);
    const plan = await planAttestation({
      read,
      minConf,
      blockHashAt: async (h) => {
        const [a, b] = await Promise.all([core.blockHash(h), second.blockHash(h)]);
        if (a !== b) throw new Error(`sources disagree on block ${h}`);
        return a;
      },
      relayHasBlock: async (hash, height) => {
        const at = await client.readContract({ address: relay, abi: BtcHeaderRelayAbi, functionName: "blockHashAt", args: [BigInt(height)] }).catch(() => null);
        return at?.toLowerCase() === hash;
      },
    });
    if ("skip" in plan) return `skip: ${plan.skip}`;
    const p = plan.attest;
    const [snap] = await handle.db
      .insert(reserveSnapshots)
      .values({ btcHeight: p.btcHeight, btcBlockHash: p.blockHashInternal, totalSats: Number(p.totalSats), utxoSetRoot: p.utxoSetRoot, utxos: p.utxos })
      .returning({ id: reserveSnapshots.id });
    const r = await sender.submit({
      to: ledger,
      data: encodeFunctionData({ abi: ReserveLedgerAbi, functionName: "attest", args: [BigInt(p.btcHeight), p.blockHashInternal, p.totalSats, p.utxoSetRoot] }),
      label: "attest",
    });
    if (r.status === "sent") await handle.db.update(reserveSnapshots).set({ attestTx: r.hash }).where(eq(reserveSnapshots.id, snap!.id));
    return `${r.status}: height ${p.btcHeight}, ${p.utxos.length} utxos, ${p.totalSats} sats, root ${p.utxoSetRoot}`;
  };

  const ac = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ac.abort());
  while (!ac.signal.aborted) {
    try {
      await sender.poll();
      last = { at: new Date().toISOString(), result: await once(), error: null };
      log.info("reserves pass", { result: last.result });
    } catch (e) {
      last = { at: new Date().toISOString(), result: "error", error: errorMessage(e) };
      log.warn("reserves pass failed", { err: e });
    }
    try {
      await writeHeartbeat(handle.db, SERVICE, await status());
    } catch (e) {
      log.warn("heartbeat failed", { err: errorMessage(e) });
    }
    await sleep(env.RESERVES_INTERVAL_SEC * 1000, ac.signal);
  }
  await handle.close();
}

main().catch((e) => {
  process.stderr.write(`${SERVICE}: fatal: ${errorMessage(e)}\n`);
  process.exit(1);
});
