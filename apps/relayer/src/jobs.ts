// Relayer jobs. Each run is idempotent: it re-reads chain and database state and only submits what is
// still missing. Inputs: btc_headers_observed / btc_payments / btc_payouts (btc-watcher, two sources
// agreed) and btc_deposits (indexer). Nothing here can mint without a proof or move anyone's funds.
import { and, asc, eq, gte, isNotNull } from "drizzle-orm";
import { encodeFunctionData, type Address, type PublicClient } from "viem";
import { BtcHeaderRelayAbi, SableBridgeAbi } from "@sablehold/abi";
import type { Db } from "@sablehold/indexer/db";
import { btcDeposits, btcHeadersObserved, btcPayments, btcPayouts } from "@sablehold/indexer/schema";
import type { Logger } from "@sablehold/indexer/kit";
import type { TxSender } from "./tx/sender";
import { concatHeaders, planHeaderBatch } from "./headers";
import { outputPaysScriptHash, verifyInclusion } from "./proofs";

export interface JobCtx {
  client: PublicClient;
  db: Db;
  sender: TxSender;
  chainId: number;
  relay: Address;
  bridge: Address;
  headerBatch: number;
  log: Logger;
}

type Hex32 = `0x${string}`;
const h32 = (s: string) => (s.startsWith("0x") ? s : `0x${s}`).toLowerCase() as Hex32;

export async function relayHeaders(c: JobCtx): Promise<string> {
  const [tipHeight, tipHash] = await Promise.all([
    c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "bestHeight" }),
    c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "bestTip" }),
  ]);
  const floor = Math.max(0, Number(tipHeight) - 144);
  const observed = await c.db.select().from(btcHeadersObserved).where(gte(btcHeadersObserved.height, floor)).orderBy(asc(btcHeadersObserved.height));
  const plan = await planHeaderBatch({
    relayTipHeight: Number(tipHeight),
    relayTipHash: tipHash,
    observed,
    isKnown: (hash) => c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "isKnown", args: [h32(hash)] }),
    maxBatch: c.headerBatch,
  });
  if (!plan.headers.length) return plan.reason;
  const r = await c.sender.submit({
    to: c.relay,
    data: encodeFunctionData({ abi: BtcHeaderRelayAbi, functionName: "submitHeaders", args: [concatHeaders(plan.headers)] }),
    label: "submitHeaders",
  });
  return `${plan.headers.length} headers from ${plan.from! + 1}: ${r.status}`;
}

export async function proveDeposits(c: JobCtx): Promise<number> {
  const rows = await c.db
    .select()
    .from(btcPayments)
    .where(and(eq(btcPayments.agreed, true), eq(btcPayments.status, "confirmed"), isNotNull(btcPayments.btcBlockHash)))
    .orderBy(asc(btcPayments.firstSeen))
    .limit(50);
  if (!rows.length) return 0;
  const minConf = await c.client.readContract({ address: c.bridge, abi: SableBridgeAbi, functionName: "minConf" });
  let sent = 0;
  for (const p of rows) {
    const id = await c.client.readContract({ address: c.bridge, abi: SableBridgeAbi, functionName: "depositIdFor", args: [h32(p.txid), p.vout] });
    if (id !== 0n) continue; // already proven (by us or anyone)
    const block = h32(p.btcBlockHash!);
    const confs = await c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "confirmations", args: [block] });
    if (confs < minConf) continue;
    const root = await c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "merkleRootOf", args: [block] });
    const proof = (p.merkleProof as string[]) ?? [];
    const v = verifyInclusion({ rawTx: p.rawTx!, merkleProof: proof, txIndex: p.txIndex!, merkleRoot: root });
    if (!v.ok || v.txid !== h32(p.txid) || !outputPaysScriptHash(p.rawTx!, p.vout, p.scriptHash)) {
      c.log.error("deposit proof failed local verification: not submitting", { key: p.key, reason: v.ok ? "txid/output mismatch" : v.reason });
      continue;
    }
    const r = await c.sender.submit({
      to: c.bridge,
      data: encodeFunctionData({
        abi: SableBridgeAbi,
        functionName: "proveDeposit",
        args: [block, h32(p.rawTx!), proof.map(h32), BigInt(p.txIndex!), p.vout],
      }),
      label: "proveDeposit",
    });
    if (r.status === "sent") sent++;
    else if (r.status !== "simulation-failed") break; // rate/fee/balance: stop this round
  }
  return sent;
}

export async function provePayouts(c: JobCtx): Promise<number> {
  const rows = await c.db.select().from(btcPayouts).where(eq(btcPayouts.agreed, true)).limit(20);
  if (!rows.length) return 0;
  const minConf = await c.client.readContract({ address: c.bridge, abi: SableBridgeAbi, functionName: "minConf" });
  let sent = 0;
  for (const p of rows) {
    const ids = (p.withdrawalIds as number[]).map(BigInt);
    const vouts = p.vouts as number[];
    const states = await Promise.all(ids.map((id) => c.client.readContract({ address: c.bridge, abi: SableBridgeAbi, functionName: "getWithdrawal", args: [id] })));
    if (states.some((w) => w.state !== 1)) continue; // something already Paid: the watcher re-plans
    const block = h32(p.btcBlockHash);
    const confs = await c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "confirmations", args: [block] });
    if (confs < minConf) continue;
    const root = await c.client.readContract({ address: c.relay, abi: BtcHeaderRelayAbi, functionName: "merkleRootOf", args: [block] });
    const proof = p.merkleProof as string[];
    const v = verifyInclusion({ rawTx: p.rawTx, merkleProof: proof, txIndex: p.txIndex, merkleRoot: root });
    if (!v.ok || v.txid !== h32(p.txid)) {
      c.log.error("payout proof failed local verification: not submitting", { txid: p.txid, reason: v.ok ? "txid mismatch" : v.reason });
      continue;
    }
    const r = await c.sender.submit({
      to: c.bridge,
      data: encodeFunctionData({ abi: SableBridgeAbi, functionName: "provePayout", args: [ids, block, h32(p.rawTx), proof.map(h32), BigInt(p.txIndex), vouts] }),
      label: "provePayout",
    });
    if (r.status === "sent") sent++;
  }
  return sent;
}

export async function mintQueued(c: JobCtx): Promise<number> {
  const queued = await c.db
    .select()
    .from(btcDeposits)
    .where(and(eq(btcDeposits.chainId, c.chainId), eq(btcDeposits.state, "queued")))
    .orderBy(asc(btcDeposits.depositId))
    .limit(20);
  let sent = 0;
  for (const d of queued) {
    const blocker = await c.client.readContract({ address: c.bridge, abi: SableBridgeAbi, functionName: "mintBlocker", args: [BigInt(d.sats)] });
    if (blocker !== 0) break; // capacity/health applies to everything behind it as well
    const r = await c.sender.submit({
      to: c.bridge,
      data: encodeFunctionData({ abi: SableBridgeAbi, functionName: "mintQueued", args: [BigInt(d.depositId)] }),
      label: "mintQueued",
    });
    if (r.status === "sent") sent++;
    // one per round: the next one's simulation must see this mint's effect on the bucket
    break;
  }
  return sent;
}
