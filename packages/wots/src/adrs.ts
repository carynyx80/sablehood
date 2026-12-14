import { ADRS_TYPE } from "./constants.js";

export interface AdrsFields {
  type: number;
  leaf?: number;
  chain?: number;
  step?: number;
  height?: number;
  index?: number;
}

function check(v: number, name: string): number {
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff)
    throw new RangeError(`ADRS ${name} out of u32 range`);
  return v;
}

/** Writes the 32-byte ADRS (Q5.2) into `out` at `offset`. Bytes 24..32 are zero. */
export function writeAdrs(out: Uint8Array, offset: number, f: AdrsFields): void {
  const dv = new DataView(out.buffer, out.byteOffset + offset, 32);
  dv.setUint32(0, check(f.type, "type"), false);
  dv.setUint32(4, check(f.leaf ?? 0, "leaf"), false);
  dv.setUint32(8, check(f.chain ?? 0, "chain"), false);
  dv.setUint32(12, check(f.step ?? 0, "step"), false);
  dv.setUint32(16, check(f.height ?? 0, "height"), false);
  dv.setUint32(20, check(f.index ?? 0, "index"), false);
  dv.setUint32(24, 0, false);
  dv.setUint32(28, 0, false);
}

/** ADRS as 32 bytes: type | leaf | chain | step | height | index (u32 BE each) | 8 zero bytes. */
export function adrs(fields: AdrsFields): Uint8Array {
  const out = new Uint8Array(32);
  writeAdrs(out, 0, fields);
  return out;
}

/** ADRS as a uint256: (type<<224)|(leaf<<192)|(chain<<160)|(step<<128)|(height<<96)|(index<<64). */
export function adrsBigInt(f: AdrsFields): bigint {
  return (
    (BigInt(check(f.type, "type")) << 224n) |
    (BigInt(check(f.leaf ?? 0, "leaf")) << 192n) |
    (BigInt(check(f.chain ?? 0, "chain")) << 160n) |
    (BigInt(check(f.step ?? 0, "step")) << 128n) |
    (BigInt(check(f.height ?? 0, "height")) << 96n) |
    (BigInt(check(f.index ?? 0, "index")) << 64n)
  );
}

export { ADRS_TYPE };
