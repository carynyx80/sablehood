import { z } from "zod";

const hex = z.string().regex(/^(0x)?([0-9a-fA-F]{2})*$/, "must be hex").transform((s) => s.toLowerCase().replace(/^0x/, ""));
const sats = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative(), z.bigint()]).transform((v) => BigInt(v));

/** One on-chain Pending withdrawal (SableBridge.getWithdrawal, state == Pending). */
export const PendingWithdrawal = z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform((v) => Number(v)),
  script: hex,
  sats,
  maxFeeSats: sats,
});
export type PendingWithdrawal = z.infer<typeof PendingWithdrawal>;

/** pending.json, written by `custody fetch` from the chain (read-only). */
export const PendingFile = z.object({
  chainId: z.number().int().positive(),
  bridge: z.string(),
  blockNumber: z.string(),
  withdrawals: z.array(PendingWithdrawal),
  /** declared reserve scripts: ReserveLedger.ReserveScriptAdded + DepositRegistry.ScriptRegistered (0x0020 ‖ hash) */
  reserveScripts: z.array(hex),
});
export type PendingFile = z.infer<typeof PendingFile>;

/** One reserve UTXO (txid in display order). witnessScript lets the hardware signers sign the input. */
export const ReserveUtxo = z.object({
  txid: hex.refine((s) => s.length === 64, "txid must be 32 bytes"),
  vout: z.number().int().nonnegative(),
  valueSats: sats,
  script: hex,
  witnessScript: hex.optional(),
});
export type ReserveUtxo = z.infer<typeof ReserveUtxo>;
export const UtxoFile = z.object({ utxos: z.array(ReserveUtxo) });

/** Which output pays which withdrawal; this is also the provePayout(ids, ..., vouts) argument order. */
export const PayoutPlan = z.object({
  payouts: z.array(z.object({ id: z.number().int().positive(), vout: z.number().int().nonnegative() })),
});
export type PayoutPlan = z.infer<typeof PayoutPlan>;

export class Refusal extends Error {
  override name = "Refusal";
  constructor(readonly problems: string[]) {
    super(`REFUSED:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
}
