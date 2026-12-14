// Build an UNSIGNED payout PSBT from on-chain Pending withdrawals and the reserve UTXO list, then run the
// same checker the signers run. No keys are involved.
import * as btc from "@scure/btc-signer";
import { hexToBytes } from "@sablehood/btc";
import { checkPayoutPsbt, estimateVsize, MAX_PAYOUT_BATCH, type CheckOptions, type PayoutSummary } from "./check";
import { Refusal, type PayoutPlan, type PendingFile, type ReserveUtxo } from "./types";

export const DUST_SATS = 330n; // P2WSH dust threshold

export interface BuildOptions extends CheckOptions {
  feeRateSatVb: number;
  /** declared reserve script that receives change */
  changeScript: string;
  /** withdrawal ids to pay (default: every Pending one, oldest first, up to 64) */
  ids?: number[];
}

export function buildPayout(pending: PendingFile, utxos: ReserveUtxo[], o: BuildOptions): { psbt: Uint8Array; plan: PayoutPlan; summary: PayoutSummary } {
  const changeScript = o.changeScript.toLowerCase().replace(/^0x/, "");
  if (!pending.reserveScripts.includes(changeScript)) throw new Refusal(["change script is not a declared reserve script"]);
  if (!(o.feeRateSatVb > 0)) throw new Refusal(["fee rate must be positive"]);
  const all = new Map(pending.withdrawals.map((w) => [w.id, w]));
  const ids = o.ids ?? [...all.keys()].sort((a, b) => a - b).slice(0, MAX_PAYOUT_BATCH);
  const missing = ids.filter((id) => !all.has(id));
  if (missing.length) throw new Refusal(missing.map((id) => `withdrawal ${id} is not Pending on-chain`));
  if (!ids.length) throw new Refusal(["no Pending withdrawals to pay"]);
  const ws = [...ids].sort((a, b) => a - b).map((id) => all.get(id)!);
  const spendable = utxos.filter((u) => pending.reserveScripts.includes(u.script)).sort((a, b) => (a.valueSats > b.valueSats ? -1 : a.valueSats < b.valueSats ? 1 : 0));
  const feeLimit = ws.reduce((s, w) => s + w.maxFeeSats, 0n);

  // fee shares: split the fee evenly across withdrawals, each capped at its maxFeeSats; the reserve pays any rest
  const shares = (fee: bigint) => {
    const n = BigInt(ws.length);
    return ws.map((w, i) => {
      const even = fee / n + (BigInt(i) < fee % n ? 1n : 0n);
      return even < w.maxFeeSats ? even : w.maxFeeSats;
    });
  };

  for (let k = 1; k <= spendable.length; k++) {
    const ins = spendable.slice(0, k);
    const totalIn = ins.reduce((s, u) => s + u.valueSats, 0n);
    for (const withChange of [true, false]) {
      const scripts = [...ws.map((w) => w.script), ...(withChange ? [changeScript] : [])];
      let fee = BigInt(Math.ceil(estimateVsize(k, scripts) * o.feeRateSatVb));
      const ded = shares(fee);
      const amounts = ws.map((w, i) => w.sats - ded[i]!);
      const paid = amounts.reduce((s, a) => s + a, 0n);
      let changeAmt = totalIn - paid - fee;
      if (changeAmt < 0n) continue;
      if (withChange && changeAmt < DUST_SATS) continue;
      if (!withChange) {
        fee += changeAmt; // leftover below dust goes to the miner
        changeAmt = 0n;
      }
      if (fee > feeLimit) continue;
      // outputs are exactly the scripts users requested on-chain (the checker enforces that), so scure's
      // "unknown output type" guard is relaxed: e.g. a P2TR key the library cannot parse is still what was asked for
      const tx = new btc.Transaction({ version: 2, allowUnknownOutputs: true });
      for (const u of ins) {
        tx.addInput({
          txid: u.txid,
          index: u.vout,
          witnessUtxo: { script: hexToBytes(u.script), amount: u.valueSats },
          ...(u.witnessScript ? { witnessScript: hexToBytes(u.witnessScript) } : {}),
        });
      }
      ws.forEach((w, i) => tx.addOutput({ script: hexToBytes(w.script), amount: amounts[i]! }));
      if (withChange) tx.addOutput({ script: hexToBytes(changeScript), amount: changeAmt });
      const psbt = tx.toPSBT();
      const plan: PayoutPlan = { payouts: ws.map((w, i) => ({ id: w.id, vout: i })) };
      return { psbt, plan, summary: checkPayoutPsbt(psbt, pending, utxos, plan, o) };
    }
  }
  throw new Refusal([`reserve UTXOs (${spendable.length}) cannot pay these withdrawals within their maxFeeSats at ${o.feeRateSatVb} sat/vB`]);
}
