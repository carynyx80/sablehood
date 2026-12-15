// btc-watcher jobs. All Bitcoin evidence written with agreed=true was returned identically by both
// sources; disagreements are recorded (agreed=false) and surfaced in status, and never proven.
import { and, asc, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { encodeFunctionData, type Address, type PublicClient } from "viem";
import { DepositRegistryAbi } from "@sablehood/abi";
import { deriveDepositAddress, type BtcNetwork } from "@sablehood/btc";
import type { Db } from "@sablehood/indexer/db";
import { btcHeadersObserved, btcPayments, btcPayouts, btcSourceStatus, depositAddresses, reserveScripts, withdrawals } from "@sablehood/indexer/schema";
import type { Logger } from "@sablehood/indexer/kit";
import { errorMessage } from "@sablehood/indexer/kit";
import type { TxSender } from "@sablehood/relayer/tx";
import { agreedBlockAt, agreedInclusion, agreedRawTx } from "./sources/compare";
import type { BitcoinCoreSource } from "./sources/core";
import type { EsploraSource } from "./sources/esplora";
import { toInternal, type Tip } from "./sources/types";
import { planPayouts } from "./payouts";

export interface WatcherCtx {
  db: Db;
  core: BitcoinCoreSource;
  second: EsploraSource;
  chainId: number;
  log: Logger;
  /** relay best height on Robinhood Chain (null when not deployed) */
  relayHeight: () => Promise<number | null>;
  maxHeadersPerPass: number;
  scriptsPerPass: number;
}

async function setSource(db: Db, source: string, ok: boolean, tip: Tip | null, detail: string | null) {
  const row = { source, ok, height: tip?.height ?? null, tipHash: tip?.hash ?? null, detail, checkedAt: new Date() };
  await db.insert(btcSourceStatus).values(row).onConflictDoUpdate({ target: btcSourceStatus.source, set: row });
}

export async function checkSources(c: WatcherCtx): Promise<{ core: Tip | null; second: Tip | null; agree: boolean }> {
  const [ra, rb] = await Promise.allSettled([c.core.tip(), c.second.tip()]);
  const core = ra.status === "fulfilled" ? ra.value : null;
  const second = rb.status === "fulfilled" ? rb.value : null;
  await setSource(c.db, "core", !!core, core, ra.status === "rejected" ? errorMessage(ra.reason) : null);
  await setSource(c.db, "second", !!second, second, rb.status === "rejected" ? errorMessage(rb.reason) : null);
  // Tips can differ for a few seconds after a new block; the comparison that matters is per block (below).
  const agree = !!core && !!second && Math.abs(core.height - second.height) <= 1;
  await setSource(c.db, "compare", agree, core, agree ? null : !core || !second ? "a source is unreachable" : `tips differ: ${core.height} vs ${second.height}`);
  return { core, second, agree };
}

export async function trackHeaders(c: WatcherCtx, tips: { core: Tip | null; second: Tip | null }): Promise<string> {
  if (!tips.core || !tips.second) return "a source is unreachable";
  const target = Math.min(tips.core.height, tips.second.height);
  const relay = await c.relayHeight();
  const [top] = await c.db.select({ h: btcHeadersObserved.height }).from(btcHeadersObserved).orderBy(desc(btcHeadersObserved.height)).limit(1);
  // re-check the last 6 stored heights every pass (Bitcoin reorgs); start near the relay tip when new
  let start = top ? top.h - 6 : relay !== null ? relay - 6 : target - 12;
  if (relay !== null && start < relay - 144) start = relay - 6;
  start = Math.max(0, Math.min(start, target));
  const end = Math.min(target, start + c.maxHeadersPerPass - 1);
  let disagreements = 0;
  for (let h = start; h <= end; h++) {
    const r = await agreedBlockAt(c.core, c.second, h);
    let row;
    if (r.block) {
      row = { height: h, hash: r.block.hashInternal, headerHex: `0x${r.block.headerHex}`, prevHash: r.block.prevInternal, agreed: true, observedAt: new Date() };
    } else {
      disagreements++;
      c.log.warn("sources disagree on a block", { height: h, reason: r.reason });
      const hash = await c.core.blockHash(h);
      const header = await c.core.header(hash);
      row = { height: h, hash: toInternal(hash), headerHex: `0x${header}`, prevHash: `0x${header.slice(8, 72)}`, agreed: false, observedAt: new Date() };
    }
    await c.db.insert(btcHeadersObserved).values(row).onConflictDoUpdate({ target: btcHeadersObserved.height, set: row });
  }
  // a shorter best chain after a reorg: drop heights above the agreed tip
  await c.db.delete(btcHeadersObserved).where(gt(btcHeadersObserved.height, target));
  return `heights ${start}..${end}, ${disagreements} disagreements`;
}

/** Operator duty: register the P2WSH script for every requested deposit index (DepositRegistry). */
export async function registerScripts(c: WatcherCtx & { client: PublicClient; registry: Address; sender: TxSender; xpubs: string[]; network: BtcNetwork }): Promise<number> {
  const rows = await c.db
    .select()
    .from(depositAddresses)
    .where(and(eq(depositAddresses.chainId, c.chainId), isNull(depositAddresses.scriptHash)))
    .orderBy(asc(depositAddresses.idx))
    .limit(20);
  let sent = 0;
  for (const r of rows) {
    const [requested, index, existing] = await c.client.readContract({ address: c.registry, abi: DepositRegistryAbi, functionName: "depositInfo", args: [r.account as Address] });
    if (!requested || index !== r.idx || existing !== `0x${"00".repeat(32)}`) continue;
    const derived = deriveDepositAddress(c.xpubs, r.idx, c.network);
    const out = await c.sender.submit({
      to: c.registry,
      data: encodeFunctionData({ abi: DepositRegistryAbi, functionName: "registerScript", args: [r.account as Address, r.idx, `0x${derived.scriptHash}`] }),
      label: "registerScript",
    });
    if (out.status === "sent") sent++;
    else if (out.status !== "simulation-failed") break;
  }
  return sent;
}

/** Payments to registered deposit scripts: mempool (one source, UI only) and confirmed (two-source proof). */
export async function trackDeposits(c: WatcherCtx, cursor: { offset: number }): Promise<string> {
  const regs = await c.db
    .select()
    .from(depositAddresses)
    .where(and(eq(depositAddresses.chainId, c.chainId), isNotNull(depositAddresses.scriptHash)))
    .orderBy(asc(depositAddresses.idx))
    .offset(cursor.offset)
    .limit(c.scriptsPerPass);
  cursor.offset = regs.length < c.scriptsPerPass ? 0 : cursor.offset + regs.length;
  let found = 0;
  let agreed = 0;
  for (const r of regs) {
    const sh = r.scriptHash!.replace(/^0x/, "");
    const script = `0020${sh}`;
    const txs = await c.second.scriptTxs(script);
    for (const tx of txs) {
      for (const [vout, o] of tx.vout.entries()) {
        if (o.scriptpubkey.toLowerCase() !== script) continue;
        found++;
        const key = `${toInternal(tx.txid)}:${vout}`;
        const [prev] = await c.db.select().from(btcPayments).where(eq(btcPayments.key, key));
        const confirmed = tx.status.confirmed && !!tx.status.block_hash;
        if (prev?.agreed && prev.btcBlockHash === (confirmed ? toInternal(tx.status.block_hash!) : null)) continue;
        const base = {
          key, txid: toInternal(tx.txid), vout, scriptHash: `0x${sh}`, account: r.account, valueSats: o.value,
          status: confirmed ? "confirmed" : "mempool",
          btcBlockHash: confirmed ? toInternal(tx.status.block_hash!) : null,
          btcHeight: tx.status.block_height ?? null, updatedAt: new Date(),
        };
        let evidence: { rawTx: string | null; merkleProof: string[] | null; txIndex: number | null; agreed: boolean } = { rawTx: null, merkleProof: null, txIndex: null, agreed: false };
        if (confirmed) {
          const coreHash = await c.core.blockHash(tx.status.block_height!).catch(() => null);
          if (coreHash === tx.status.block_hash!.toLowerCase()) {
            const inc = await agreedInclusion(c.core, c.second, tx.txid, tx.status.block_hash!);
            if (inc.ok) {
              evidence = { rawTx: inc.value.rawTx, merkleProof: inc.value.proof, txIndex: inc.value.txIndex, agreed: true };
              agreed++;
            } else c.log.warn("deposit evidence disagreement: no proof", { reason: inc.reason });
          } else c.log.warn("core does not have this block on its best chain: no proof", { height: tx.status.block_height });
        }
        const row = { ...base, ...evidence };
        await c.db.insert(btcPayments).values(row).onConflictDoUpdate({ target: btcPayments.key, set: row });
      }
    }
  }
  return `${regs.length} scripts, ${found} outputs, ${agreed} newly agreed`;
}

/** Custodian payouts for pending withdrawals -> btc_payouts (agreed evidence only). */
/**
 * provePayout's prevTxs: the stripped txs whose outputs the payout spends, each agreed between both sources
 * (block hash from the second source's tx status; both must return the same bytes hashing to the txid).
 */
export async function agreedPrevTxs(c: Pick<WatcherCtx, "core" | "second">, txids: string[]): Promise<{ ok: true; value: string[] } | { ok: false; reason: string }> {
  const out: string[] = [];
  for (const t of txids) {
    const st = (await c.second.tx(t)).status;
    if (!st.confirmed || !st.block_hash) return { ok: false, reason: `previous tx ${t} is not confirmed` };
    const raw = await agreedRawTx(c.core, c.second, t, st.block_hash);
    if (!raw.ok) return { ok: false, reason: `previous tx ${t}: ${raw.reason}` };
    out.push(raw.value);
  }
  return { ok: true, value: out };
}

export async function trackPayouts(c: WatcherCtx): Promise<string> {
  const pending = await c.db.select().from(withdrawals).where(and(eq(withdrawals.chainId, c.chainId), eq(withdrawals.state, "pending"))).limit(200);
  if (!pending.length) return "no pending withdrawals";
  const regs = await c.db.select({ sh: depositAddresses.scriptHash }).from(depositAddresses).where(and(eq(depositAddresses.chainId, c.chainId), isNotNull(depositAddresses.scriptHash)));
  const declared = await c.db.select({ s: reserveScripts.script }).from(reserveScripts).where(eq(reserveScripts.chainId, c.chainId));
  const reserve = new Set([...regs.map((r) => `0020${r.sh!.replace(/^0x/, "")}`), ...declared.map((d) => d.s.replace(/^0x/, ""))]);
  const ws = pending.map((w) => ({ id: w.withdrawalId, script: w.script.replace(/^0x/, ""), sats: w.sats, maxFeeSats: w.maxFeeSats }));
  const txs = (await Promise.all([...new Set(ws.map((w) => w.script))].map((s) => c.second.scriptTxs(s)))).flat();
  const plans = planPayouts(ws, txs, reserve);
  let stored = 0;
  for (const p of plans) {
    const coreHash = await c.core.blockHash(p.height).catch(() => null);
    if (coreHash !== p.blockHash) continue;
    const inc = await agreedInclusion(c.core, c.second, p.txid, p.blockHash);
    const prev = inc.ok ? await agreedPrevTxs(c, p.prevTxids) : null;
    const agreed = inc.ok && !!prev?.ok;
    const row = {
      txid: toInternal(p.txid), btcBlockHash: toInternal(p.blockHash), btcHeight: p.height,
      txIndex: inc.ok ? inc.value.txIndex : -1, rawTx: inc.ok ? inc.value.rawTx : "0x", merkleProof: inc.ok ? inc.value.proof : [],
      withdrawalIds: p.ids, vouts: p.vouts, prevTxs: prev?.ok ? prev.value : [], agreed, updatedAt: new Date(),
    };
    if (!inc.ok) c.log.warn("payout evidence disagreement: no proof", { reason: inc.reason });
    else if (!prev?.ok) c.log.warn("payout funding evidence disagreement: no proof", { txid: p.txid, reason: prev?.reason });
    await c.db.insert(btcPayouts).values(row).onConflictDoUpdate({ target: btcPayouts.txid, set: row });
    stored++;
  }
  return `${pending.length} pending, ${plans.length} payout txs found, ${stored} stored`;
}
