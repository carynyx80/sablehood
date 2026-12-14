// Decide whether to attest. Pure: inputs are the two-source UTXO read and what the relay knows.
import type { TwoSourceUtxos } from "@sablehold/btc-watcher/sources";
import { toInternal } from "@sablehold/btc-watcher/sources";
import { totalSats, utxoSetRoot } from "./root";

export interface AttestationPlan {
  btcHeight: number;
  blockHashDisplay: string;
  blockHashInternal: `0x${string}`;
  totalSats: bigint;
  utxoSetRoot: `0x${string}`;
  utxos: { txid: string; vout: number; valueSats: string; script: string; height: number }[];
}

/**
 * Attest at the block `minConf - 1` below the agreed tip: that block has exactly minConf confirmations,
 * which ReserveLedger requires for reserveHealthy(), and every counted UTXO is at least that deep.
 */
export async function planAttestation(args: {
  read: TwoSourceUtxos;
  minConf: number;
  blockHashAt: (height: number) => Promise<string>;
  relayHasBlock: (hashInternal: `0x${string}`, height: number) => Promise<boolean>;
}): Promise<{ attest: AttestationPlan } | { skip: string }> {
  if (!args.read.agree) return { skip: `sources disagree: ${args.read.reason}` };
  const height = args.read.tip.height - args.minConf + 1;
  if (height < 0) return { skip: "chain too short" };
  const display = await args.blockHashAt(height);
  const internal = toInternal(display);
  if (!(await args.relayHasBlock(internal, height))) return { skip: `relay does not have block ${height} on its best chain yet` };
  const utxos = args.read.utxos.map((u) => ({ txid: u.txid, vout: u.vout, valueSats: u.valueSats.toString(), script: u.script, height: u.height }));
  return {
    attest: {
      btcHeight: height,
      blockHashDisplay: display,
      blockHashInternal: internal,
      totalSats: totalSats(utxos),
      utxoSetRoot: utxoSetRoot(utxos),
      utxos,
    },
  };
}
