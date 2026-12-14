import { BtcError, concatBytes, equalBytes } from "./bytes.js";
import { sha256d } from "./hash.js";

export const MAX_MERKLE_DEPTH = 24;

/** Bitcoin Merkle root over internal-order txids (odd levels duplicate their last hash). */
export function merkleRoot(txids: readonly Uint8Array[]): Uint8Array {
  if (txids.length === 0) throw new BtcError("empty tx list");
  let level = txids.slice();
  while (level.length > 1) {
    if (level.length % 2) level.push(level[level.length - 1]!);
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256d(concatBytes(level[i]!, level[i + 1]!)));
    level = next;
  }
  return level[0]!;
}

export function merkleProof(txids: readonly Uint8Array[], index: number): Uint8Array[] {
  if (!Number.isInteger(index) || index < 0 || index >= txids.length) throw new BtcError("index out of range");
  const proof: Uint8Array[] = [];
  let level = txids.slice();
  let idx = index;
  while (level.length > 1) {
    if (level.length % 2) level.push(level[level.length - 1]!);
    proof.push(level[idx ^ 1]!);
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256d(concatBytes(level[i]!, level[i + 1]!)));
    level = next;
    idx >>= 1;
  }
  return proof;
}

/** Inclusion proof check; the index must fit in the proof height and depth is capped at 24. */
export function merkleVerify(leaf: Uint8Array, proof: readonly Uint8Array[], index: number, root: Uint8Array): boolean {
  if (proof.length > MAX_MERKLE_DEPTH) return false;
  if (!Number.isInteger(index) || index < 0 || index >= 2 ** proof.length) return false;
  let h = leaf;
  let idx = index;
  for (const sib of proof) {
    if (sib.length !== 32) return false;
    h = idx & 1 ? sha256d(concatBytes(sib, h)) : sha256d(concatBytes(h, sib));
    idx = Math.floor(idx / 2);
  }
  return equalBytes(h, root);
}
