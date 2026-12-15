import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { BtcError, bytesToHex, hexToBytes, leToBigInt, reverse } from "./bytes.js";

export function sha256(b: Uint8Array): Uint8Array {
  return nobleSha256(b);
}

/** Bitcoin's double SHA-256 (internal byte order). */
export function sha256d(b: Uint8Array): Uint8Array {
  return nobleSha256(nobleSha256(b));
}

export function hash160(b: Uint8Array): Uint8Array {
  return ripemd160(nobleSha256(b));
}

/** Internal-order hash -> display (RPC / explorer) hex. */
export function toDisplay(h: Uint8Array): string {
  return bytesToHex(reverse(h));
}

/** Display hex -> internal-order hash. */
export function fromDisplay(s: string): Uint8Array {
  const b = hexToBytes(s);
  if (b.length !== 32) throw new BtcError("hash must be 32 bytes");
  return reverse(b);
}

/** A sha256d digest interpreted as Bitcoin's little-endian uint256. */
export function hashToBigInt(h: Uint8Array): bigint {
  return leToBigInt(h);
}
