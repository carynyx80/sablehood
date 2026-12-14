// Test-only in-memory Bitcoin source and synthetic transaction builder.
import { bytesToHex, concatBytes, encodeVarint, hexToBytes, merkleRoot, sha256d, u32LE } from "@sablehold/btc";
import type { BtcSource, Tip, Utxo } from "../src/sources/types";

const le64 = (v: bigint) => { const b = new Uint8Array(8); let x = v; for (let i = 0; i < 8; i++) { b[i] = Number(x & 0xffn); x >>= 8n; } return b; };
export const rev = (h: string) => h.match(/../g)!.reverse().join("");

/** Stripped tx with one input and the given outputs; `withWitness` returns the BIP-144 form too. */
export function buildTx(salt: number, outs: { script: string; value: bigint }[], prevScriptSalt = 0) {
  const prev = sha256d(Uint8Array.of(salt, prevScriptSalt));
  const body = [encodeVarint(1), prev, u32LE(0), encodeVarint(0), u32LE(0xffffffff), encodeVarint(outs.length),
    ...outs.flatMap((o) => { const s = hexToBytes(o.script); return [le64(o.value), encodeVarint(s.length), s]; })];
  const stripped = concatBytes(u32LE(2), ...body, u32LE(0));
  const witness = concatBytes(u32LE(2), Uint8Array.of(0, 1), ...body, Uint8Array.of(1, 4, 1, 2, 3, 4), u32LE(0));
  const txidDisplay = rev(bytesToHex(sha256d(stripped)));
  return { stripped: bytesToHex(stripped), witness: bytesToHex(witness), txid: txidDisplay };
}

export interface FakeBlockData { height: number; txs: { txid: string; hex: string }[]; header: string; hash: string }

export function buildBlock(height: number, prevDisplay: string, txs: { txid: string; hex: string }[]): FakeBlockData {
  const root = merkleRoot(txs.map((t) => hexToBytes(rev(t.txid))));
  const header = concatBytes(u32LE(2), hexToBytes(rev(prevDisplay)), root, u32LE(1_700_000_000 + height), u32LE(0x207fffff), u32LE(height));
  return { height, txs, header: bytesToHex(header), hash: rev(bytesToHex(sha256d(header))) };
}

export class FakeSource implements BtcSource {
  blocks: FakeBlockData[] = [];
  utxoList: Utxo[] = [];
  tipOverride: Tip | null = null;
  rawOverride = new Map<string, string>();
  constructor(readonly name: string) {}
  async tip(): Promise<Tip> { const b = this.blocks.at(-1)!; return this.tipOverride ?? { height: b.height, hash: b.hash }; }
  async blockHash(h: number) { const b = this.blocks.find((x) => x.height === h); if (!b) throw new Error("no block"); return b.hash; }
  async header(hash: string) { return this.blocks.find((b) => b.hash === hash)!.header; }
  async txids(hash: string) { return this.blocks.find((b) => b.hash === hash)!.txs.map((t) => t.txid); }
  async rawTx(txid: string) { if (this.rawOverride.has(txid)) return this.rawOverride.get(txid)!; for (const b of this.blocks) for (const t of b.txs) if (t.txid === txid) return t.hex; throw new Error("no tx"); }
  async utxos(scripts: string[]) { return { tip: await this.tip(), utxos: this.utxoList.filter((u) => scripts.includes(u.script)) }; }
}
