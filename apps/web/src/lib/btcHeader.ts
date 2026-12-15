// Parsing of an 80-byte Bitcoin block header for display (the intro prints one field by field).

export interface HeaderFields {
  version: number;
  prevHash: string; // display order (big-endian hex)
  merkleRoot: string; // display order
  time: number;
  bits: string; // compact target as 8 hex chars, display order
  nonce: number;
}

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 2) throw new Error("invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const le32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

export function parseHeader(hex: string): HeaderFields {
  const b = hexToBytes(hex);
  if (b.length !== 80) throw new Error("a block header is exactly 80 bytes");
  return {
    version: le32(b, 0) | 0,
    prevHash: toHex(b.slice(4, 36).reverse()),
    merkleRoot: toHex(b.slice(36, 68).reverse()),
    time: le32(b, 68),
    bits: le32(b, 72).toString(16).padStart(8, "0"),
    nonce: le32(b, 76),
  };
}

/** The Bitcoin genesis block header (height 0), shown as a labelled example when no live header is supplied. */
export const GENESIS_HEADER_HEX =
  "0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c";
export const GENESIS_HASH = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";
export const GENESIS_HEIGHT = 0;

export function formatHeaderTime(time: number): string {
  return new Date(time * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
}
