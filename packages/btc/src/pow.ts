import { BtcError, equalBytes, readU32LE } from "./bytes.js";
import { hashToBigInt, sha256d } from "./hash.js";

export const HEADER_SIZE = 80;
export const DIFFICULTY_ADJUSTMENT_INTERVAL = 2016;
export const TARGET_TIMESPAN = 14 * 24 * 60 * 60;
export const MTP_WINDOW = 11;
/** consensus.powLimit for mainnet: 0x00000000ffff...ff */
export const MAINNET_POW_LIMIT = (1n << 224n) - 1n;
/** Largest target any network allows (regtest-style). */
export const REGTEST_POW_LIMIT = (1n << 255n) - 1n;
const U256_MASK = (1n << 256n) - 1n;

export interface Header {
  version: number;
  /** internal byte order */
  prevHash: Uint8Array;
  /** internal byte order */
  merkleRoot: Uint8Array;
  timestamp: number;
  bits: number;
  nonce: number;
  /** sha256d of the 80 bytes, internal byte order */
  hash: Uint8Array;
  raw: Uint8Array;
}

export function parseHeader(raw: Uint8Array): Header {
  if (raw.length !== HEADER_SIZE) throw new BtcError("header must be exactly 80 bytes");
  return {
    version: readU32LE(raw, 0) | 0,
    prevHash: raw.slice(4, 36),
    merkleRoot: raw.slice(36, 68),
    timestamp: readU32LE(raw, 68),
    bits: readU32LE(raw, 72),
    nonce: readU32LE(raw, 76),
    hash: sha256d(raw),
    raw: raw.slice(),
  };
}

export interface Compact {
  target: bigint;
  negative: boolean;
  overflow: boolean;
}

/** arith_uint256::SetCompact including the negative / overflow flags. */
export function decodeCompact(bits: number): Compact {
  if (!Number.isInteger(bits) || bits < 0 || bits > 0xffffffff) throw new BtcError("nBits must be a uint32");
  const size = bits >>> 24;
  let word = bits & 0x007fffff;
  let target: bigint;
  if (size <= 3) {
    word >>>= 8 * (3 - size);
    target = BigInt(word);
  } else {
    target = (BigInt(word) << BigInt(8 * (size - 3))) & U256_MASK;
  }
  const negative = word !== 0 && (bits & 0x00800000) !== 0;
  const overflow = word !== 0 && (size > 34 || (word > 0xff && size > 33) || (word > 0xffff && size > 32));
  return { target, negative, overflow };
}

/** DeriveTarget(): rejects negative, zero, overflowing or above-limit targets. */
export function targetFromBits(bits: number, powLimit: bigint = MAINNET_POW_LIMIT): bigint {
  const c = decodeCompact(bits);
  if (c.negative) throw new BtcError("negative compact target");
  if (c.overflow) throw new BtcError("compact target overflows 256 bits");
  if (c.target === 0n) throw new BtcError("zero target");
  if (c.target > powLimit) throw new BtcError("target above proof-of-work limit");
  return c.target;
}

function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

/** arith_uint256::GetCompact for a non-negative uint256. */
export function encodeCompact(target: bigint): number {
  if (target < 0n || target > U256_MASK) throw new BtcError("target must be a uint256");
  let size = Math.floor((bitLength(target) + 7) / 8);
  let compact: number;
  if (size <= 3) compact = Number((target << BigInt(8 * (3 - size))) & 0xffffffffn);
  else compact = Number((target >> BigInt(8 * (size - 3))) & 0xffffffffn);
  if (compact & 0x00800000) {
    compact >>>= 8;
    size += 1;
  }
  return (compact | (size << 24)) >>> 0;
}

export function checkPow(hash: Uint8Array, bits: number, powLimit: bigint = MAINNET_POW_LIMIT): boolean {
  let target: bigint;
  try {
    target = targetFromBits(bits, powLimit);
  } catch {
    return false;
  }
  return hashToBigInt(hash) <= target;
}

/** CalculateNextWorkRequired() (mainnet rules). */
export function retarget(
  prevBits: number,
  firstBlockTime: number,
  lastBlockTime: number,
  powLimit: bigint = MAINNET_POW_LIMIT,
): number {
  let actual = lastBlockTime - firstBlockTime;
  if (actual < TARGET_TIMESPAN / 4) actual = TARGET_TIMESPAN / 4;
  if (actual > TARGET_TIMESPAN * 4) actual = TARGET_TIMESPAN * 4;
  let t = (decodeCompact(prevBits).target * BigInt(actual)) & U256_MASK;
  t /= BigInt(TARGET_TIMESPAN);
  if (t > powLimit) t = powLimit;
  return encodeCompact(t);
}

export function retargetClamp(firstBlockTime: number, lastBlockTime: number): "none" | "lower" | "upper" {
  const actual = lastBlockTime - firstBlockTime;
  if (actual < TARGET_TIMESPAN / 4) return "lower";
  if (actual > TARGET_TIMESPAN * 4) return "upper";
  return "none";
}

/** GetBlockProof(): floor(2^256 / (target + 1)); 0 for invalid nBits. */
export function blockWork(bits: number): bigint {
  const c = decodeCompact(bits);
  if (c.negative || c.overflow || c.target === 0n) return 0n;
  return (1n << 256n) / (c.target + 1n);
}

/** Median of the last <= 11 timestamps (oldest first). */
export function medianTimePast(timestamps: readonly number[]): number {
  const w = timestamps.slice(-MTP_WINDOW);
  if (w.length === 0) throw new BtcError("no timestamps");
  w.sort((a, b) => a - b);
  return w[Math.floor(w.length / 2)]!;
}

export interface ChainStep {
  height: number;
  hash: Uint8Array;
  work: bigint;
}

/**
 * Validate a contiguous run of headers after a known parent (mainnet rules).
 * `mtpHistory` ends with the parent's timestamp; `epochFirstTime` is the first timestamp of the
 * parent's retarget epoch.
 */
export function validateChain(
  headers: readonly Uint8Array[],
  startHeight: number,
  mtpHistory: readonly number[],
  epochFirstTime: number,
  parent?: Uint8Array,
  powLimit: bigint = MAINNET_POW_LIMIT,
): ChainStep[] {
  if (mtpHistory.length === 0) throw new BtcError("need parent timestamp");
  let hist = mtpHistory.slice(-MTP_WINDOW);
  let parentBits = parent ? parseHeader(parent).bits : undefined;
  let parentHash = parent ? sha256d(parent) : undefined;
  let firstTime = epochFirstTime;
  const out: ChainStep[] = [];
  headers.forEach((raw, i) => {
    const h = parseHeader(raw);
    const height = startHeight + i;
    if (parentHash && !equalBytes(h.prevHash, parentHash)) throw new BtcError(`broken link at height ${height}`);
    if (parentBits !== undefined) {
      const want =
        height % DIFFICULTY_ADJUSTMENT_INTERVAL === 0
          ? retarget(parentBits, firstTime, hist[hist.length - 1]!, powLimit)
          : parentBits;
      if (h.bits !== want) throw new BtcError(`wrong nBits at height ${height}`);
    }
    if (!checkPow(h.hash, h.bits, powLimit)) throw new BtcError(`insufficient proof of work at height ${height}`);
    if (h.timestamp <= medianTimePast(hist)) throw new BtcError(`timestamp not above median-time-past at ${height}`);
    if (height % DIFFICULTY_ADJUSTMENT_INTERVAL === 0) firstTime = h.timestamp;
    hist = [...hist, h.timestamp].slice(-MTP_WINDOW);
    parentBits = h.bits;
    parentHash = h.hash;
    out.push({ height, hash: h.hash, work: blockWork(h.bits) });
  });
  return out;
}
