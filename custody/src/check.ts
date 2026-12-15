// The custody guard. A payout PSBT is accepted only if EVERY input is a listed reserve UTXO and EVERY output
// either pays an on-chain Pending withdrawal (exact script, sats - maxFeeSats <= amount <= sats) or returns
// change to a declared reserve script, and the fee is within the withdrawals' maxFeeSats. Anything else is
// refused with the full list of reasons. Signers run `custody check` on the exact PSBT they are asked to sign.
import * as btc from "@scure/btc-signer";
import { bytesToHex, scriptToAddress, type BtcNetwork } from "@sablehood/btc";
import { Refusal, type PayoutPlan, type PendingFile, type ReserveUtxo } from "./types";

export const MAX_PAYOUT_BATCH = 64; // SableBridge.MAX_PAYOUT_BATCH
export const MAX_PREV_TXS = 64; // SableBridge.MAX_PREV_TXS: distinct funding transactions one provePayout can show

export interface CheckOptions {
  network: BtcNetwork;
  /** refuse fee rates above this (sat/vB), using the worst-case 2-of-3 P2WSH size estimate */
  maxFeeRateSatVb?: number;
}

export interface PayoutSummary {
  inputs: { txid: string; vout: number; valueSats: bigint }[];
  payouts: { id: number; vout: number; address: string; amountSats: bigint; requestedSats: bigint; deductedSats: bigint; maxFeeSats: bigint }[];
  change: { vout: number; address: string; amountSats: bigint }[];
  totalInSats: bigint;
  totalOutSats: bigint;
  feeSats: bigint;
  feeLimitSats: bigint;
  estimatedVsize: number;
  text: string;
}

const addr = (script: string, network: BtcNetwork) => {
  try {
    return scriptToAddress(Uint8Array.from(Buffer.from(script, "hex")), network);
  } catch {
    return `script:${script}`;
  }
};

/** Worst-case virtual size: every input a 2-of-3 P2WSH spend (104.25 vB), outputs as given. */
export function estimateVsize(inputs: number, outputScripts: string[]): number {
  const weight = 42 + inputs * 417 + outputScripts.reduce((w, s) => w + (8 + 1 + s.length / 2) * 4, 0);
  return Math.ceil(weight / 4);
}

export function checkPayoutPsbt(psbt: Uint8Array, pending: PendingFile, utxos: ReserveUtxo[], plan: PayoutPlan, opts: CheckOptions): PayoutSummary {
  const problems: string[] = [];
  let tx: btc.Transaction;
  try {
    tx = btc.Transaction.fromPSBT(psbt, { allowUnknownOutputs: true });
  } catch (e) {
    throw new Refusal([`PSBT does not parse: ${(e as Error).message}`]);
  }
  const reserve = new Set(pending.reserveScripts);
  const byOutpoint = new Map(utxos.map((u) => [`${u.txid}:${u.vout}`, u]));
  const withdrawals = new Map(pending.withdrawals.map((w) => [w.id, w]));

  // ---- inputs
  const inputs: PayoutSummary["inputs"] = [];
  const seenIn = new Set<string>();
  let totalIn = 0n;
  for (let i = 0; i < tx.inputsLength; i++) {
    const inp = tx.getInput(i);
    const txid = inp.txid ? bytesToHex(inp.txid) : "";
    const op = `${txid}:${inp.index}`;
    if (seenIn.has(op)) problems.push(`input ${i} spends ${op} twice`);
    seenIn.add(op);
    const u = byOutpoint.get(op);
    if (!u) {
      problems.push(`input ${i} (${op}) is not in the reserve UTXO list`);
      continue;
    }
    if (!reserve.has(u.script)) problems.push(`input ${i} (${op}) is not locked by a declared reserve script`);
    if (!inp.witnessUtxo) problems.push(`input ${i} (${op}) has no witnessUtxo`);
    else {
      if (bytesToHex(inp.witnessUtxo.script) !== u.script) problems.push(`input ${i} (${op}) witnessUtxo script differs from the reserve list`);
      if (inp.witnessUtxo.amount !== u.valueSats) problems.push(`input ${i} (${op}) witnessUtxo amount ${inp.witnessUtxo.amount} differs from the reserve list (${u.valueSats})`);
    }
    totalIn += u.valueSats;
    inputs.push({ txid, vout: inp.index ?? -1, valueSats: u.valueSats });
  }
  if (tx.inputsLength === 0) problems.push("transaction has no inputs");
  const fundingTxs = new Set(inputs.map((x) => x.txid)).size;
  if (fundingTxs > MAX_PREV_TXS) problems.push(`inputs come from ${fundingTxs} different transactions; provePayout accepts at most ${MAX_PREV_TXS} (consolidate the reserve first)`);

  // ---- outputs
  const outs = Array.from({ length: tx.outputsLength }, (_, i) => {
    const o = tx.getOutput(i);
    return { script: o.script ? bytesToHex(o.script) : "", amount: o.amount ?? 0n };
  });
  const totalOut = outs.reduce((s, o) => s + o.amount, 0n);
  const planned = new Map<number, number>(); // vout -> id
  const payouts: PayoutSummary["payouts"] = [];
  if (plan.payouts.length === 0) problems.push("plan pays no withdrawal");
  if (plan.payouts.length > MAX_PAYOUT_BATCH) problems.push(`plan pays ${plan.payouts.length} withdrawals; provePayout accepts at most ${MAX_PAYOUT_BATCH}`);
  const seenIds = new Set<number>();
  let prevVout = -1;
  let feeLimit = 0n;
  for (const p of plan.payouts) {
    if (seenIds.has(p.id)) problems.push(`withdrawal ${p.id} is paid twice`);
    seenIds.add(p.id);
    if (p.vout <= prevVout) problems.push(`plan vouts must be strictly increasing (provePayout rule): ${p.vout} after ${prevVout}`);
    prevVout = p.vout;
    if (planned.has(p.vout)) problems.push(`output ${p.vout} is assigned to two withdrawals`);
    planned.set(p.vout, p.id);
    const w = withdrawals.get(p.id);
    const o = outs[p.vout];
    if (!w) {
      problems.push(`withdrawal ${p.id} is not Pending on-chain`);
      continue;
    }
    if (!o) {
      problems.push(`withdrawal ${p.id}: output ${p.vout} does not exist`);
      continue;
    }
    feeLimit += w.maxFeeSats;
    if (o.script !== w.script) problems.push(`withdrawal ${p.id}: output ${p.vout} pays ${addr(o.script, opts.network)}, not the requested ${addr(w.script, opts.network)}`);
    const min = w.sats - w.maxFeeSats;
    if (o.amount < min) problems.push(`withdrawal ${p.id}: output ${p.vout} pays ${o.amount} sats, below the on-chain minimum ${min} (sats ${w.sats} - maxFee ${w.maxFeeSats})`);
    if (o.amount > w.sats) problems.push(`withdrawal ${p.id}: output ${p.vout} pays ${o.amount} sats, more than the requested ${w.sats}`);
    payouts.push({ id: p.id, vout: p.vout, address: addr(o.script, opts.network), amountSats: o.amount, requestedSats: w.sats, deductedSats: w.sats - o.amount, maxFeeSats: w.maxFeeSats });
  }
  const change: PayoutSummary["change"] = [];
  outs.forEach((o, i) => {
    if (planned.has(i)) return;
    if (!reserve.has(o.script)) problems.push(`output ${i} pays ${o.amount} sats to ${addr(o.script, opts.network)}, which is neither a planned withdrawal nor a declared reserve script`);
    else change.push({ vout: i, address: addr(o.script, opts.network), amountSats: o.amount });
  });

  // ---- fee
  const fee = totalIn - totalOut;
  const vsize = estimateVsize(tx.inputsLength, outs.map((o) => o.script));
  if (fee < 0n) problems.push(`outputs (${totalOut}) exceed inputs (${totalIn})`);
  if (fee > feeLimit) problems.push(`fee ${fee} sats exceeds the sum of the withdrawals' maxFeeSats (${feeLimit})`);
  if (opts.maxFeeRateSatVb !== undefined && fee > BigInt(Math.ceil(opts.maxFeeRateSatVb * vsize))) {
    problems.push(`fee rate ${(Number(fee) / vsize).toFixed(1)} sat/vB exceeds the cap ${opts.maxFeeRateSatVb} sat/vB`);
  }
  if (problems.length) throw new Refusal(problems);

  const text = [
    `PAYOUT CHECK PASSED (chain ${pending.chainId}, bridge ${pending.bridge}, state at block ${pending.blockNumber})`,
    `Inputs (${inputs.length}, all listed reserve UTXOs): ${totalIn} sats`,
    ...inputs.map((x) => `  ${x.txid}:${x.vout}  ${x.valueSats} sats`),
    `Withdrawals paid (${payouts.length}):`,
    ...payouts.map((p) => `  #${p.id} -> output ${p.vout}  ${p.address}  ${p.amountSats} sats (requested ${p.requestedSats}, fee share ${p.deductedSats} <= maxFee ${p.maxFeeSats})`),
    `Change to reserve (${change.length}):`,
    ...change.map((c) => `  output ${c.vout}  ${c.address}  ${c.amountSats} sats`),
    `Fee: ${fee} sats (limit ${feeLimit}), ~${(Number(fee) / vsize).toFixed(1)} sat/vB at worst-case ${vsize} vB`,
    `provePayout ids: [${payouts.map((p) => p.id).join(", ")}]  vouts: [${payouts.map((p) => p.vout).join(", ")}]`,
  ].join("\n");
  return { inputs, payouts, change, totalInSats: totalIn, totalOutSats: totalOut, feeSats: fee, feeLimitSats: feeLimit, estimatedVsize: vsize, text };
}
