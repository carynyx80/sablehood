// Test-only Bitcoin helpers: regtest-difficulty headers mined in-process, simple transactions and Merkle
// proofs, built with @sablehood/btc. Nothing here signs a real Bitcoin transaction (the relay and the
// bridge check headers, Merkle inclusion and outputs, not input signatures).
import { bytesToHex, concatBytes, encodeVarint, merkleProof, merkleRoot, sha256d, u32LE } from "@sablehood/btc";

const REGTEST_BITS = 0x207fffff;
const TARGET = 0x7fffffn << (8n * (0x20n - 3n));
const le64 = (v: bigint) => Uint8Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
const toBig = (internal: Uint8Array) => BigInt("0x" + bytesToHex(Uint8Array.from(internal).reverse()));
const hex = (b: Uint8Array) => `0x${bytesToHex(b)}` as `0x${string}`;

export function mineHeader(prev: Uint8Array, root: Uint8Array, time: number) {
  for (let nonce = 0; ; nonce++) {
    const header = concatBytes(u32LE(0x20000000), prev, root, u32LE(time), u32LE(REGTEST_BITS), u32LE(nonce));
    const hash = sha256d(header);
    if (toBig(hash) <= TARGET) return { header, hash };
  }
}

let seed = 1;
export interface Outpoint {
  /** internal byte order */
  txid: Uint8Array;
  vout: number;
}

/**
 * A stripped transaction with one unsigned input and the given outputs. The input spends `spend` when given
 * (a payout must spend reserve outputs), otherwise an arbitrary outpoint (a deposit from outside the reserve).
 */
export function rawTx(outputs: { script: Uint8Array; value: bigint }[], spend?: Outpoint) {
  const raw = concatBytes(
    u32LE(2),
    encodeVarint(1),
    spend ? spend.txid : sha256d(Uint8Array.of(seed++ & 0xff, (seed >> 8) & 0xff, 0x5a)),
    u32LE(spend ? spend.vout : 0),
    encodeVarint(0),
    u32LE(0xffffffff),
    encodeVarint(outputs.length),
    ...outputs.flatMap((o) => [le64(o.value), encodeVarint(o.script.length), o.script]),
    u32LE(0),
  );
  return { raw, txid: sha256d(raw) };
}

export interface MinedTx {
  raw: `0x${string}`;
  /** internal byte order */
  txid: Uint8Array;
  /** display order, as explorers print it */
  txidDisplay: string;
  blockHash: `0x${string}`;
  blockHashDisplay: string;
  proof: `0x${string}`[];
  txIndex: bigint;
}

/** Builds `count` headers on top of `prev`; the first block contains `tx` (with two filler txids). */
export function mineBlocks(prev: Uint8Array, startTime: number, count: number, tx?: { raw: Uint8Array; txid: Uint8Array }) {
  const fillers = [sha256d(Uint8Array.of(0xf1, seed & 0xff)), sha256d(Uint8Array.of(0xf2, seed & 0xff))];
  const ids = tx ? [fillers[0]!, tx.txid, fillers[1]!] : [];
  const headers: Uint8Array[] = [];
  let first: Uint8Array | null = null;
  let p = prev;
  let time = startTime;
  for (let i = 0; i < count; i++) {
    time += 600;
    const root = i === 0 && tx ? merkleRoot(ids) : sha256d(u32LE(seed++ * 7919 + i));
    const m = mineHeader(p, root, time);
    headers.push(m.header);
    if (i === 0) first = m.hash;
    p = m.hash;
  }
  const mined: MinedTx | null =
    tx && first
      ? {
          raw: hex(tx.raw),
          txid: tx.txid,
          txidDisplay: bytesToHex(Uint8Array.from(tx.txid).reverse()),
          blockHash: hex(first),
          blockHashDisplay: bytesToHex(Uint8Array.from(first).reverse()),
          proof: merkleProof(ids, 1).map(hex),
          txIndex: 1n,
        }
      : null;
  return { headers: hex(concatBytes(...headers)), tip: p, lastTime: time, first: first ? hex(first) : null, mined };
}
