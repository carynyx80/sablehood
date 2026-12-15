import { BtcError, compareBytes, concatBytes } from "./bytes.js";
import { sha256 } from "./hash.js";

export type ScriptType = "p2wpkh" | "p2wsh" | "p2tr" | "p2pkh" | "p2sh" | "op_return" | "p2pk" | "other";

export const WITHDRAWAL_SCRIPT_TYPES: readonly ScriptType[] = ["p2wpkh", "p2wsh", "p2tr", "p2pkh", "p2sh"];

export function classifyScript(s: Uint8Array): ScriptType {
  const n = s.length;
  if (n === 22 && s[0] === 0x00 && s[1] === 0x14) return "p2wpkh";
  if (n === 34 && s[0] === 0x00 && s[1] === 0x20) return "p2wsh";
  if (n === 34 && s[0] === 0x51 && s[1] === 0x20) return "p2tr";
  if (n === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return "p2pkh";
  if (n === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return "p2sh";
  if (n >= 1 && s[0] === 0x6a) return "op_return";
  if ((n === 35 && s[0] === 0x21 && s[34] === 0xac) || (n === 67 && s[0] === 0x41 && s[66] === 0xac)) return "p2pk";
  return "other";
}

/** Output patterns SableBridge accepts for withdrawals. */
export function isWithdrawalScript(s: Uint8Array): boolean {
  return WITHDRAWAL_SCRIPT_TYPES.includes(classifyScript(s));
}

/** sortedmulti(m, ...) witness script; keys sorted lexicographically (BIP-67). */
export function sortedMultiScript(m: number, pubkeys: readonly Uint8Array[]): Uint8Array {
  const n = pubkeys.length;
  if (!(1 <= m && m <= n && n <= 16)) throw new BtcError("bad multisig parameters");
  for (const pk of pubkeys) {
    if (pk.length !== 33 || (pk[0] !== 2 && pk[0] !== 3)) throw new BtcError("compressed public keys required");
  }
  const keys = pubkeys.slice().sort(compareBytes);
  const parts: Uint8Array[] = [Uint8Array.of(0x50 + m)];
  for (const k of keys) parts.push(Uint8Array.of(33), k);
  parts.push(Uint8Array.of(0x50 + n, 0xae));
  return concatBytes(...parts);
}

export function p2wshScriptPubKey(witnessScript: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(0x00, 0x20), sha256(witnessScript));
}
