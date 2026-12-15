import type { Hex } from "viem";
import { SIG_BYTES, toBytes, toHex, verify } from "@sablehood/wots";

// Offline signing: everything happens in this tab. The mnemonic and the tree stay in memory and are dropped
// when the page is left; the only persistent record is the one-time-key ledger (root, leaf, digest, time) in
// IndexedDB, which holds no secret and exists so a leaf is never used for two digests.

/**
 * IndexedDB name of that ledger. Kept apart from the vault screen's ledger, and shared with the guardian step of
 * /govern, so a guardian key used on either screen is never offered again on the other one in this browser.
 */
export const OFFLINE_LEDGER_DB = "offline-wots-ledger";

/** A 32-byte digest from user input (0x-prefixed or bare hex, spaces ignored), or null. */
export function parseDigest(input: string): Hex | null {
  const s = input.replace(/\s+/g, "");
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(s)) return null;
  return toHex(toBytes(s.startsWith("0x") || s.startsWith("0X") ? s : `0x${s}`));
}

/** A 20-byte address from user input, lowercased, or null. */
export function parseAddress(input: string): Hex | null {
  const s = input.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(s) ? (s.toLowerCase() as Hex) : null;
}

export function parseEpoch(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n <= 255 ? n : null;
}

export function parseLeaf(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n < 1024 ? n : null;
}

export function parseChainId(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,12}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** What the export carries: public values only. */
export interface SignatureExport {
  v: 1;
  scheme: "wots+";
  chainId: number;
  contract: Hex;
  epoch: number;
  root: Hex;
  leaf: number;
  digest: Hex;
  sig: Hex;
}

export function buildExport(x: Omit<SignatureExport, "v" | "scheme">): SignatureExport {
  if (toBytes(x.sig).length !== SIG_BYTES) throw new RangeError("signature must be 2,500 bytes");
  return { v: 1, scheme: "wots+", ...x };
}

/** Parses an export back and checks the signature verifies; null otherwise. */
export function checkExport(text: string): SignatureExport | null {
  try {
    const v = JSON.parse(text) as SignatureExport;
    if (v?.v !== 1 || v.scheme !== "wots+") return null;
    return verify(v.digest, v.root, v.leaf, v.sig) ? v : null;
  } catch {
    return null;
  }
}

export const exportFileName = (x: Pick<SignatureExport, "chainId" | "leaf" | "digest">) =>
  `wots-signature-${x.chainId}-leaf${x.leaf}-${x.digest.slice(2, 10)}.json`;
