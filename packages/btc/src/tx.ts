import { BtcError, concatBytes, readU32LE, readU64LE } from "./bytes.js";
import { sha256d } from "./hash.js";

/** Bitcoin Core MAX_SIZE for CompactSize values. */
export const MAX_COMPACT_SIZE = 0x02000000;

/** Read a canonical CompactSize; returns [value, newOffset]. */
export function readVarint(b: Uint8Array, off = 0): [number, number] {
  if (off >= b.length) throw new BtcError("truncated");
  const first = b[off]!;
  if (first < 0xfd) return [first, off + 1];
  let v: number;
  let next: number;
  if (first === 0xfd) {
    if (off + 3 > b.length) throw new BtcError("truncated");
    v = b[off + 1]! | (b[off + 2]! << 8);
    if (v < 0xfd) throw new BtcError("non-canonical varint");
    next = off + 3;
  } else if (first === 0xfe) {
    v = readU32LE(b, off + 1);
    if (v < 0x10000) throw new BtcError("non-canonical varint");
    next = off + 5;
  } else {
    const big = readU64LE(b, off + 1);
    if (big < 0x100000000n) throw new BtcError("non-canonical varint");
    if (big > BigInt(MAX_COMPACT_SIZE)) throw new BtcError("varint too large");
    v = Number(big);
    next = off + 9;
  }
  if (v > MAX_COMPACT_SIZE) throw new BtcError("varint too large");
  return [v, next];
}

export function encodeVarint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >>> 8);
  if (n <= 0xffffffff) return Uint8Array.of(0xfe, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24);
  const lo = n % 0x100000000;
  const hi = Math.floor(n / 0x100000000);
  return concatBytes(Uint8Array.of(0xff), encodeU32(lo), encodeU32(hi));
}

function encodeU32(n: number): Uint8Array {
  return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
}

export interface TxIn {
  prevTxid: Uint8Array;
  prevVout: number;
  scriptSig: Uint8Array;
  sequence: number;
}

export interface TxOut {
  value: bigint;
  script: Uint8Array;
}

export interface Tx {
  version: number;
  inputs: TxIn[];
  outputs: TxOut[];
  locktime: number;
  /** internal byte order */
  txid: Uint8Array;
  raw: Uint8Array;
}

function take(b: Uint8Array, off: number, n: number): [Uint8Array, number] {
  if (n < 0 || off + n > b.length) throw new BtcError("truncated");
  return [b.subarray(off, off + n), off + n];
}

/**
 * Parse a stripped (non-witness) serialization. Rejects 64-byte transactions, the BIP-144
 * marker (zero input count), empty output lists, non-canonical varints and trailing bytes.
 */
export function parseTx(raw: Uint8Array): Tx {
  if (raw.length === 64) throw new BtcError("64-byte transaction rejected");
  let off = 0;
  let chunk: Uint8Array;
  [chunk, off] = take(raw, off, 4);
  const version = readU32LE(chunk, 0) | 0;
  let nIn: number;
  [nIn, off] = readVarint(raw, off);
  if (nIn === 0) throw new BtcError("segwit marker / zero inputs");
  if (nIn * 41 > raw.length - off) throw new BtcError("truncated");
  const inputs: TxIn[] = [];
  for (let i = 0; i < nIn; i++) {
    let prev: Uint8Array;
    [prev, off] = take(raw, off, 32);
    const prevVout = readU32LE(raw, off);
    off += 4;
    let len: number;
    [len, off] = readVarint(raw, off);
    let ss: Uint8Array;
    [ss, off] = take(raw, off, len);
    const sequence = readU32LE(raw, off);
    off += 4;
    inputs.push({ prevTxid: prev.slice(), prevVout, scriptSig: ss.slice(), sequence });
  }
  let nOut: number;
  [nOut, off] = readVarint(raw, off);
  if (nOut === 0) throw new BtcError("no outputs");
  if (nOut * 9 > raw.length - off) throw new BtcError("truncated");
  const outputs: TxOut[] = [];
  for (let i = 0; i < nOut; i++) {
    const value = readU64LE(raw, off);
    off += 8;
    let len: number;
    [len, off] = readVarint(raw, off);
    let s: Uint8Array;
    [s, off] = take(raw, off, len);
    outputs.push({ value, script: s.slice() });
  }
  const locktime = readU32LE(raw, off);
  off += 4;
  if (off !== raw.length) throw new BtcError("trailing bytes");
  return { version, inputs, outputs, locktime, txid: sha256d(raw), raw: raw.slice() };
}

/** BIP-144 serialization -> stripped serialization (identity for non-witness txs). */
export function stripWitness(raw: Uint8Array): Uint8Array {
  if (!(raw.length > 6 && raw[4] === 0x00 && raw[5] !== 0x00)) return raw.slice();
  let off = 6;
  const start = off;
  let n: number;
  [n, off] = readVarint(raw, off);
  const nIn = n;
  for (let i = 0; i < nIn; i++) {
    off += 36;
    [n, off] = readVarint(raw, off);
    off += n + 4;
  }
  [n, off] = readVarint(raw, off);
  const nOut = n;
  for (let i = 0; i < nOut; i++) {
    off += 8;
    [n, off] = readVarint(raw, off);
    off += n;
  }
  if (off > raw.length) throw new BtcError("truncated");
  const body = raw.subarray(start, off);
  for (let i = 0; i < nIn; i++) {
    let items: number;
    [items, off] = readVarint(raw, off);
    for (let j = 0; j < items; j++) {
      [n, off] = readVarint(raw, off);
      off += n;
    }
  }
  if (off + 4 !== raw.length) throw new BtcError("trailing or missing bytes");
  return concatBytes(raw.subarray(0, 4), body, raw.subarray(off));
}
