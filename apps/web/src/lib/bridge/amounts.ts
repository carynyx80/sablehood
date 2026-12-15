// Withdrawal inputs: amounts in sats or BTC (exact integer sats, no floating point), Bitcoin address
// validation for the configured network, and the checks SableBridge.requestWithdrawal applies.
import { bytesToHex, validateAddress, type BtcNetwork, type ScriptType } from "@sablehood/btc";
import { parseUnits } from "@/lib/format";

export type AmountUnit = "sats" | "btc";
export const MAX_SATS = 2_100_000_000_000_000n;

/** "0.001" BTC → 100000n; "25,000" sats → 25000n. Null for anything that is not an exact sat amount. */
export function parseSatsInput(input: string, unit: AmountUnit): bigint | null {
  const v = parseUnits(input, unit === "btc" ? 8 : 0);
  if (v === null || v > MAX_SATS) return null;
  return v;
}

export type ParsedAddress =
  | { ok: true; type: ScriptType; scriptHex: `0x${string}` }
  | { ok: false; reason: "empty" | "invalid" | "not-withdrawable"; detail?: string };

/** Checksum, network prefix and witness-version rules via @sablehood/btc; only scripts the bridge accepts pass. */
export function parseWithdrawAddress(address: string, network: BtcNetwork): ParsedAddress {
  const a = address.trim();
  if (!a) return { ok: false, reason: "empty" };
  const r = validateAddress(a, network);
  if (!r.valid || !r.script || !r.type) return { ok: false, reason: "invalid", detail: r.error };
  if (!r.withdrawable) return { ok: false, reason: "not-withdrawable", detail: r.type };
  return { ok: true, type: r.type, scriptHex: `0x${bytesToHex(r.script)}` };
}

export type WithdrawProblem = "amount" | "below-min" | "balance" | "fee" | "fee-too-high";

/** The same conditions requestWithdrawal reverts on, checked before the wallet is asked to sign. */
export function withdrawProblems(p: { sats: bigint | null; maxFeeSats: bigint | null; minWithdrawalSats: bigint; balance: bigint }): WithdrawProblem[] {
  const out: WithdrawProblem[] = [];
  if (p.sats === null || p.sats <= 0n) out.push("amount");
  else {
    if (p.sats < p.minWithdrawalSats) out.push("below-min");
    if (p.sats > p.balance) out.push("balance");
  }
  if (p.maxFeeSats === null) out.push("fee");
  else if (p.sats !== null && p.maxFeeSats >= p.sats) out.push("fee-too-high");
  return out;
}

/** What arrives on Bitcoin at worst and at best: sats − maxFee … sats. */
export function receiveRange(sats: bigint, maxFeeSats: bigint): { min: bigint; max: bigint } {
  return { min: sats - maxFeeSats, max: sats };
}
