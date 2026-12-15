import { describe, expect, it } from "vitest";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { EMPTY_ROOT, sortUtxos, totalSats, utxoLeaf, utxoSetRoot, verifyAttestation } from "../src/root";
import { VECTOR_UTXOS } from "./vector";

// Independent implementation written from docs/reserves-root.md: noble keccak + hand-built bytes, no viem.
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from(h.replace(/^0x/, "").match(/../g) ?? [], (x) => parseInt(x, 16));
const beN = (v: bigint, n: number) => unhex(v.toString(16).padStart(n * 2, "0"));
function indepLeaf(u: { txid: string; vout: number; valueSats: string; script: string }) {
  const s = unhex(u.script);
  return keccak_256(new Uint8Array([0, ...unhex(u.txid), ...beN(BigInt(u.vout), 4), ...beN(BigInt(u.valueSats), 8), ...beN(BigInt(s.length), 4), ...s]));
}
function indepRoot(us: typeof VECTOR_UTXOS) {
  if (!us.length) return "0x" + "00".repeat(32);
  let level: Uint8Array[] = [...us].sort((a, b) => (a.txid === b.txid ? a.vout - b.vout : a.txid < b.txid ? -1 : 1)).map(indepLeaf);
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? keccak_256(new Uint8Array([1, ...level[i]!, ...level[i + 1]!])) : level[i]!);
    level = next;
  }
  return "0x" + hex(level[0]!);
}

// Values printed in docs/reserves-root.md (leaf of aa..:0 also checked with `cast keccak`).
const LEAVES = [
  "0x130b321f89844391a590d310323ebec4265eced5714d82be97f8d37c02b10f6c",
  "0x2370c26586d5fee55dd3c3524dc9e12e920def0b647bc15f1f6ce619fb8e6821",
  "0xd32748e090c1ec76e93422800d943529bd7775ee6d7316ecac9edc0bb28bdd50",
];
const ROOT = "0xfbd16cd9feaa9cccb52dce5b7a28acaa813cee4e97c030bd7317c7ff163a30d0";

describe("reserve utxo set root v1", () => {
  it("matches the fixed vector", () => {
    expect(sortUtxos(VECTOR_UTXOS).map(utxoLeaf)).toEqual(LEAVES);
    expect(utxoSetRoot(VECTOR_UTXOS)).toBe(ROOT);
    expect(totalSats(VECTOR_UTXOS)).toBe(2_100_000_050_001_000n);
  });
  it("matches an independent recomputation", () => {
    expect(indepRoot(VECTOR_UTXOS)).toBe(ROOT);
    expect("0x" + hex(indepLeaf(VECTOR_UTXOS[0]!))).toBe(LEAVES[2]);
    for (let n = 0; n <= 3; n++) expect(utxoSetRoot(VECTOR_UTXOS.slice(0, n))).toBe(indepRoot(VECTOR_UTXOS.slice(0, n)));
  });
  it("is independent of input order, 0x prefixes and letter case", () => {
    const shuffled = [VECTOR_UTXOS[2]!, VECTOR_UTXOS[0]!, VECTOR_UTXOS[1]!].map((u) => ({ ...u, txid: "0x" + u.txid.toUpperCase(), script: "0x" + u.script }));
    expect(utxoSetRoot(shuffled)).toBe(ROOT);
  });
  it("handles empty and single sets", () => {
    expect(utxoSetRoot([])).toBe(EMPTY_ROOT);
    expect(utxoSetRoot([VECTOR_UTXOS[0]!])).toBe(LEAVES[2]);
  });
  it("rejects duplicates and malformed entries", () => {
    expect(() => utxoSetRoot([VECTOR_UTXOS[0]!, { ...VECTOR_UTXOS[0]!, valueSats: "1" }])).toThrow(/duplicate/);
    expect(() => utxoSetRoot([{ ...VECTOR_UTXOS[0]!, txid: "ab" }])).toThrow(/32 bytes/);
    expect(() => utxoSetRoot([{ ...VECTOR_UTXOS[0]!, vout: -1 }])).toThrow(/vout/);
    expect(() => utxoSetRoot([{ ...VECTOR_UTXOS[0]!, valueSats: "2100000000000001" }])).toThrow(/value/);
  });
  it("changes when any field changes", () => {
    const base = utxoSetRoot(VECTOR_UTXOS);
    expect(utxoSetRoot([{ ...VECTOR_UTXOS[0]!, valueSats: "50000001" }, ...VECTOR_UTXOS.slice(1)])).not.toBe(base);
    expect(utxoSetRoot([{ ...VECTOR_UTXOS[0]!, script: "0014" + "11".repeat(20) }, ...VECTOR_UTXOS.slice(1)])).not.toBe(base);
  });
  it("verifies an attestation", () => {
    expect(verifyAttestation(VECTOR_UTXOS, { totalSats: "2100000050001000", utxoSetRoot: ROOT.toUpperCase().replace("0X", "0x") })).toMatchObject({ rootMatches: true, totalMatches: true });
    expect(verifyAttestation(VECTOR_UTXOS.slice(1), { totalSats: 1n, utxoSetRoot: ROOT })).toMatchObject({ rootMatches: false, totalMatches: false });
  });
});
