// Detect custodian payout transactions for pending withdrawals. A candidate must (1) spend ONLY reserve
// outputs (registered deposit scripts or declared reserve scripts): SableBridge.provePayout rejects a tx with
// any other input (InputNotReserve), and a user paying their own withdrawal address is never mistaken for a
// payout; and (2) contain, for each withdrawal it pays, an output to the exact script with value
// >= sats - maxFeeSats. One output pays at most one withdrawal. `prevTxids` are the distinct txs the inputs
// spend (provePayout's prevTxs evidence, at most MAX_PREV_TXS).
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
  /** distinct txids (display order) of the outputs the payout spends, in first-use order */
  prevTxids: string[];
}

/** SableBridge.MAX_PREV_TXS */
export const MAX_PREV_TXS = 64;

export function planPayouts(withdrawals: PendingWithdrawal[], txs: EsploraTx[], reserveScripts: Set<string>): PayoutPlan[] {
  const seen = new Set<string>();
  const plans: PayoutPlan[] = [];
  for (const tx of txs) {
    if (seen.has(tx.txid) || !tx.status.confirmed || !tx.status.block_hash || tx.status.block_height === undefined) continue;
    seen.add(tx.txid);
    const reserveFunded = tx.vin.length > 0 && tx.vin.every((i) => i.prevout && reserveScripts.has(normHex(i.prevout.scriptpubkey)));
    if (!reserveFunded) continue;
    const prevTxids = [...new Set(tx.vin.map((i) => normHex(i.txid)))];
    if (prevTxids.length > MAX_PREV_TXS) continue;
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
    plans.push({ txid: normHex(tx.txid), blockHash: normHex(tx.status.block_hash), height: tx.status.block_height, ids: pairs.map((p) => p.id), vouts: pairs.map((p) => p.vout), prevTxids });
  }
  return plans;
}
