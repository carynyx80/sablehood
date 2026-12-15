import { H_TREE, LEAVES, LEN, OFF_AUTH, OFF_CHAINS, OFF_PUBSEED, SIG_BYTES } from "./constants.js";
import { type BytesLike, type Hex, equalBytes, toBytes, toHex } from "./bytes.js";
import { digits } from "./digits.js";
import { Hasher, type Tree, treeNode } from "./tree.js";

function checkLeaf(leaf: number): void {
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= LEAVES)
    throw new RangeError("leaf out of range (0..1023)");
}

/**
 * Pure WOTS+ signature (Q5.6) of the 32-byte digest `m` with one-time key `leaf`.
 * Layout: u32 leaf ‖ pubSeed ‖ σ_0 … σ_66 ‖ auth[0] … auth[9] — 2,500 bytes.
 *
 * This function enforces nothing about leaf reuse. Applications must sign through
 * `createSigner`, which enforces the Q5.9 ledger discipline.
 */
export function sign(tree: Tree, skSeed: BytesLike, leaf: number, m: BytesLike): Hex {
  checkLeaf(leaf);
  const d = digits(m);
  const pubSeed = toBytes(tree.pubSeed, 32);
  const hs = new Hasher(pubSeed, toBytes(skSeed, 32));
  const out = new Uint8Array(SIG_BYTES);
  new DataView(out.buffer).setUint32(0, leaf, false);
  out.set(pubSeed, OFF_PUBSEED);
  for (let c = 0; c < LEN; c++) {
    out.set(hs.chain(hs.sk(leaf, c), leaf, c, 0, d[c]!), OFF_CHAINS + 32 * c);
  }
  for (let h = 0; h < H_TREE; h++) {
    out.set(treeNode(tree, h, (leaf >> h) ^ 1), OFF_AUTH + 32 * h);
  }
  return toHex(out);
}

/**
 * WOTS+ verification (Q5.7). Never throws: malformed input returns false.
 */
export function verify(m: BytesLike, root: BytesLike, leaf: number, sig: BytesLike): boolean {
  try {
    if (typeof leaf !== "number" || !Number.isInteger(leaf) || leaf < 0 || leaf >= LEAVES)
      return false;
    const s = toBytes(sig);
    if (s.length !== SIG_BYTES) return false;
    const msg = toBytes(m);
    const r = toBytes(root);
    if (msg.length !== 32 || r.length !== 32) return false;
    const header = new DataView(s.buffer, s.byteOffset, 4).getUint32(0, false);
    if (header !== leaf) return false;
    const pubSeed = s.slice(OFF_PUBSEED, OFF_PUBSEED + 32);
    const d = digits(msg);
    const hs = new Hasher(pubSeed);
    const ends = new Uint8Array(LEN * 32);
    for (let c = 0; c < LEN; c++) {
      const sigma = s.subarray(OFF_CHAINS + 32 * c, OFF_CHAINS + 32 * c + 32);
      ends.set(hs.chain(sigma, leaf, c, d[c]!, 15 - d[c]!), 32 * c);
    }
    let x = hs.leafCompress(leaf, ends);
    let idx = leaf;
    for (let h = 0; h < H_TREE; h++) {
      const a = s.subarray(OFF_AUTH + 32 * h, OFF_AUTH + 32 * h + 32);
      x = (idx & 1) === 0 ? hs.node(h + 1, idx >> 1, x, a) : hs.node(h + 1, idx >> 1, a, x);
      idx >>= 1;
    }
    return equalBytes(hs.root(x), r);
  } catch {
    return false;
  }
}
