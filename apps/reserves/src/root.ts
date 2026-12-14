// Reserve UTXO set root, version 1. Normative definition: docs/reserves-root.md.
// This module is the single implementation: the reserves job, the api (/v1/reserves) and the web
// /reserves page all import it (`@sablehood/reserves/root`). Browser-safe (no Node APIs).
import { keccak256, toBytes, concat, type Hex } from "viem";

export interface ReserveUtxo {
  /** txid in DISPLAY byte order (as explorers and bitcoin-cli print it), 64 hex chars, optional 0x */
  txid: string;
  vout: number;
  /** satoshis */
  valueSats: bigint | number | string;
  /** scriptPubKey hex, optional 0x */
  script: string;
}

export const ROOT_VERSION = 1;
export const EMPTY_ROOT: Hex = `0x${"00".repeat(32)}`;
const LEAF_PREFIX = Uint8Array.of(0x00);
const NODE_PREFIX = Uint8Array.of(0x01);

const clean = (h: string) => {
  const x = h.toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]*$/.test(x) || x.length % 2) throw new Error("not hex");
  return x;
};
const be = (v: bigint, bytes: number) => {
  const out = new Uint8Array(bytes);
  let x = v;
  for (let i = bytes - 1; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  if (x !== 0n) throw new Error("value out of range");
  return out;
};

function normalise(u: ReserveUtxo): { txid: string; vout: number; value: bigint; script: string } {
  const txid = clean(u.txid);
  if (txid.length !== 64) throw new Error("txid must be 32 bytes");
  if (!Number.isInteger(u.vout) || u.vout < 0 || u.vout > 0xffffffff) throw new Error("vout out of range");
  const value = BigInt(u.valueSats);
  if (value < 0n || value > 2_100_000_000_000_000n) throw new Error("value out of range");
  const script = clean(u.script);
  if (script.length / 2 > 10_000) throw new Error("script too long");
  return { txid, vout: u.vout, value, script };
}

/** Canonical order: txid (display bytes) ascending, then vout ascending. Duplicate outpoints are rejected. */
export function sortUtxos<T extends ReserveUtxo>(utxos: readonly T[]): T[] {
  const sorted = [...utxos].sort((a, b) => {
    const ta = clean(a.txid);
    const tb = clean(b.txid);
    return ta < tb ? -1 : ta > tb ? 1 : a.vout - b.vout;
  });
  for (let i = 1; i < sorted.length; i++) {
    if (clean(sorted[i]!.txid) === clean(sorted[i - 1]!.txid) && sorted[i]!.vout === sorted[i - 1]!.vout) throw new Error("duplicate outpoint");
  }
  return sorted;
}

/** leaf = keccak256(0x00 ‖ txid(32, display order) ‖ u32be(vout) ‖ u64be(value) ‖ u32be(len(script)) ‖ script) */
export function utxoLeaf(u: ReserveUtxo): Hex {
  const n = normalise(u);
  const script = toBytes(`0x${n.script}`);
  return keccak256(concat([LEAF_PREFIX, toBytes(`0x${n.txid}`), be(BigInt(n.vout), 4), be(n.value, 8), be(BigInt(script.length), 4), script]));
}

/** node = keccak256(0x01 ‖ left ‖ right); an odd node at the end of a level moves up unchanged. */
export function utxoSetRoot(utxos: readonly ReserveUtxo[]): Hex {
  if (utxos.length === 0) return EMPTY_ROOT;
  let level: Hex[] = sortUtxos(utxos).map(utxoLeaf);
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const r = level[i + 1];
      next.push(r === undefined ? level[i]! : keccak256(concat([NODE_PREFIX, toBytes(level[i]!), toBytes(r)])));
    }
    level = next;
  }
  return level[0]!;
}

export function totalSats(utxos: readonly ReserveUtxo[]): bigint {
  return utxos.reduce((s, u) => s + BigInt(u.valueSats), 0n);
}

/** Recompute total and root from a published list and compare with an attestation. */
export function verifyAttestation(utxos: readonly ReserveUtxo[], attested: { totalSats: bigint | string; utxoSetRoot: string }) {
  const root = utxoSetRoot(utxos);
  const total = totalSats(utxos);
  return {
    root,
    total,
    rootMatches: root.toLowerCase() === attested.utxoSetRoot.toLowerCase(),
    totalMatches: total === BigInt(attested.totalSats),
  };
}

