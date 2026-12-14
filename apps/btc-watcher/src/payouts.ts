// Detect custodian payout transactions for pending withdrawals. A candidate must (1) spend at least one
// reserve output (a registered deposit script or a declared reserve script) — so a user paying their own
// withdrawal address is never mistaken for a payout — and (2) contain, for each withdrawal it pays, an
// output to the exact script with value >= sats - maxFeeSats. One output pays at most one withdrawal.
import type { EsploraTx } from "./sources/esplora";
import { normHex } from "./sources/types";

export interface PendingWithdrawal {
  id: number;
  script: string; // hex
  sats: number;
  maxFeeSats: number;
}

export interface PayoutPlan {
  txid: string; // display order
  blockHash: string; // display order
  height: number;
  ids: number[];
  vouts: number[];
}

export function planPayouts(withdrawals: PendingWithdrawal[], txs: EsploraTx[], reserveScripts: Set<string>): PayoutPlan[] {
  const seen = new Set<string>();
  const plans: PayoutPlan[] = [];
  for (const tx of txs) {
    if (seen.has(tx.txid) || !tx.status.confirmed || !tx.status.block_hash || tx.status.block_height === undefined) continue;
    seen.add(tx.txid);
    const spendsReserve = tx.vin.some((i) => i.prevout && reserveScripts.has(normHex(i.prevout.scriptpubkey)));
    if (!spendsReserve) continue;
    const used = new Set<number>();
    const pairs: { id: number; vout: number }[] = [];
    for (const w of [...withdrawals].sort((a, b) => a.id - b.id)) {
      const min = w.sats - w.maxFeeSats;
      const vout = tx.vout.findIndex((o, i) => !used.has(i) && normHex(o.scriptpubkey) === normHex(w.script) && o.value >= min);
      if (vout < 0) continue;
      used.add(vout);
      pairs.push({ id: w.id, vout });
    }
    if (!pairs.length) continue;
    pairs.sort((a, b) => a.vout - b.vout); // provePayout requires strictly increasing vouts
    plans.push({ txid: normHex(tx.txid), blockHash: normHex(tx.status.block_hash), height: tx.status.block_height, ids: pairs.map((p) => p.id), vouts: pairs.map((p) => p.vout) });
  }
  return plans;
}
