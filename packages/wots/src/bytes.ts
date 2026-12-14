import { keccak_256 } from "@noble/hashes/sha3.js";

export type Hex = `0x${string}`;
export type BytesLike = Uint8Array | Hex | string;

const HEX_RE = /^(0x)?[0-9a-fA-F]*$/;

/** Parses 0x-prefixed (or bare) hex, or returns a copy-free view of a Uint8Array. */
export function toBytes(x: BytesLike, expectedLength?: number): Uint8Array {
  let out: Uint8Array;
  if (x instanceof Uint8Array) {
    out = x;
  } else if (typeof x === "string") {
    if (!HEX_RE.test(x)) throw new TypeError("invalid hex string");
    const s = x.startsWith("0x") || x.startsWith("0X") ? x.slice(2) : x;
    if (s.length % 2 !== 0) throw new TypeError("hex string has odd length");
    out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
    }
  } else {
    throw new TypeError("expected Uint8Array or hex string");
  }
  if (expectedLength !== undefined && out.length !== expectedLength) {
    throw new RangeError(`expected ${expectedLength} bytes, got ${out.length}`);
  }
  return out;
}

const HEX_CHARS = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** Lowercase, 0x-prefixed, full-width hex (Q4). */
export function toHex(b: Uint8Array): Hex {
  let s = "0x";
  for (let i = 0; i < b.length; i++) s += HEX_CHARS[b[i]!];
  return s as Hex;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** Big-endian u32 (Q4). */
export function u32(x: number): Uint8Array {
  if (!Number.isInteger(x) || x < 0 || x > 0xffffffff) throw new RangeError("u32 out of range");
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, x, false);
  return out;
}

/** Big-endian u256 (Q4). */
export function u256(x: bigint | number): Uint8Array {
  let v = BigInt(x);
  if (v < 0n || v >= 1n << 256n) throw new RangeError("u256 out of range");
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/** Raw 20-byte address (Q4). Accepts any hex casing (checksum not enforced). */
export function addressBytes(a: BytesLike): Uint8Array {
  return toBytes(a, 20);
}

/** H(x) = Keccak-256 (Ethereum keccak256, original Keccak padding; not FIPS SHA3-256). */
export function H(...parts: Uint8Array[]): Uint8Array {
  return keccak_256(parts.length === 1 ? parts[0]! : concatBytes(...parts));
}
