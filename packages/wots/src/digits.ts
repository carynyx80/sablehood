import { LEN, LEN1 } from "./constants.js";
import { type BytesLike, toBytes } from "./bytes.js";

/** C = Σ (15 − d[i]) over the 64 message digits (range 0..960). */
export function checksum(msgDigits: ArrayLike<number>): number {
  let c = 0;
  for (let i = 0; i < LEN1; i++) c += 15 - msgDigits[i]!;
  return c;
}

/** Base-16 digits of a 32-byte digest plus the 3 checksum digits (Q5.5). Returns 67 values in 0..15. */
export function digits(m: BytesLike): number[] {
  const b = toBytes(m, 32);
  const d: number[] = new Array(LEN);
  for (let j = 0; j < 32; j++) {
    d[2 * j] = b[j]! >> 4;
    d[2 * j + 1] = b[j]! & 0x0f;
  }
  const c = checksum(d);
  d[64] = (c >> 8) & 0xf;
  d[65] = (c >> 4) & 0xf;
  d[66] = c & 0xf;
  return d;
}
