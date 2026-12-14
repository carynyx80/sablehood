import { keccak_256 } from "@noble/hashes/sha3.js";
import { ADRS_TYPE, H_TREE, LEAVES, LEN, NODE_COUNT, STEPS } from "./constants.js";
import { type BytesLike, type Hex, equalBytes, toBytes, toHex } from "./bytes.js";
import { writeAdrs } from "./adrs.js";
import type { Seeds } from "./seeds.js";

/**
 * A built WOTS+ Merkle tree. `nodes` holds the 2,047 tree nodes (32 bytes each), level by level:
 * node(0, 0..1023) = the leaf public keys, then node(1, 0..511), …, node(10, 0) = merkleRoot.
 * The tree holds no secret material: signing additionally needs skSeed.
 */
export interface Tree {
  root: Hex;
  merkleRoot: Hex;
  pubSeed: Hex;
  nodes: Uint8Array;
}

/** Progress callback: `done` / `total` are counted in Keccak calls (1,099,776 per tree). */
export type ProgressFn = (done: number, total: number) => void;

/** Keccak calls per leaf: 67 secret derivations + 67×15 chain steps + 1 leaf compression. */
const HASHES_PER_LEAF = LEN + LEN * STEPS + 1;
export const TREE_HASH_COUNT = LEAVES * HASHES_PER_LEAF + (LEAVES - 1) + 1;

/** Index (in nodes of 32 bytes) of the first node at height h. */
export function levelStart(h: number): number {
  // Σ_{k<h} 2^(10−k) = 2048 − 2^(11−h)
  return 2048 - (1 << (H_TREE + 1 - h));
}

export function nodeIndex(h: number, i: number): number {
  if (!Number.isInteger(h) || h < 0 || h > H_TREE) throw new RangeError("height out of range");
  if (!Number.isInteger(i) || i < 0 || i >= 1 << (H_TREE - h))
    throw new RangeError("index out of range");
  return levelStart(h) + i;
}

/** node(h, i) as a 32-byte view into `nodes`. */
export function treeNode(tree: Pick<Tree, "nodes">, h: number, i: number): Uint8Array {
  const k = nodeIndex(h, i);
  return tree.nodes.subarray(32 * k, 32 * k + 32);
}

/** Internal hashing context; reuses fixed buffers so no allocation happens per chain step. */
export class Hasher {
  readonly pubSeed: Uint8Array;
  private readonly buf64 = new Uint8Array(64); // skSeed | ADRS
  private readonly buf96 = new Uint8Array(96); // pubSeed | ADRS | x
  private readonly buf128 = new Uint8Array(128); // pubSeed | ADRS | left | right
  private readonly leafBuf = new Uint8Array(64 + LEN * 32); // pubSeed | ADRS | e_0..e_66
  private readonly dv96: DataView;

  constructor(pubSeed: Uint8Array, skSeed?: Uint8Array) {
    this.pubSeed = pubSeed;
    if (skSeed) this.buf64.set(skSeed, 0);
    this.buf96.set(pubSeed, 0);
    this.buf128.set(pubSeed, 0);
    this.leafBuf.set(pubSeed, 0);
    this.dv96 = new DataView(this.buf96.buffer);
  }

  /** sk(leaf, c) = H(skSeed ‖ ADRS(type=4, leaf, chain=c)). */
  sk(leaf: number, c: number): Uint8Array {
    writeAdrs(this.buf64, 32, { type: ADRS_TYPE.SECRET, leaf, chain: c });
    return keccak_256(this.buf64);
  }

  /** chain(x, leaf, c, from, count): x = F(leaf, c, s, x) for s = from … from+count−1. */
  chain(x: Uint8Array, leaf: number, c: number, from: number, count: number): Uint8Array {
    if (count === 0) return x.slice();
    const b = this.buf96;
    const dv = this.dv96;
    writeAdrs(b, 32, { type: ADRS_TYPE.CHAIN, leaf, chain: c });
    b.set(x, 64);
    let out = x;
    for (let s = from; s < from + count; s++) {
      dv.setUint32(32 + 12, s, false);
      out = keccak_256(b);
      b.set(out, 64);
    }
    return out;
  }

  /** H(pubSeed ‖ ADRS(type=1, leaf) ‖ e_0 ‖ … ‖ e_66), ends given as one 2,144-byte buffer. */
  leafCompress(leaf: number, ends: Uint8Array): Uint8Array {
    writeAdrs(this.leafBuf, 32, { type: ADRS_TYPE.LEAF_PK, leaf });
    this.leafBuf.set(ends, 64);
    return keccak_256(this.leafBuf);
  }

  /** H(pubSeed ‖ ADRS(type=2, height=h, index=i) ‖ left ‖ right). */
  node(h: number, i: number, left: Uint8Array, right: Uint8Array): Uint8Array {
    writeAdrs(this.buf128, 32, { type: ADRS_TYPE.TREE_NODE, height: h, index: i });
    this.buf128.set(left, 64);
    this.buf128.set(right, 96);
    return keccak_256(this.buf128);
  }

  /** root = H(pubSeed ‖ ADRS(type=3) ‖ merkleRoot). */
  root(merkleRoot: Uint8Array): Uint8Array {
    writeAdrs(this.buf96, 32, { type: ADRS_TYPE.ROOT });
    this.buf96.set(merkleRoot, 64);
    return keccak_256(this.buf96);
  }
}

/** pkLeaf(leaf) for the given seeds (Q5.4). */
export function pkLeaf(seeds: Seeds, leaf: number): Uint8Array {
  const hs = new Hasher(toBytes(seeds.pubSeed, 32), toBytes(seeds.skSeed, 32));
  return computeLeaf(hs, leaf, new Uint8Array(LEN * 32));
}

function computeLeaf(hs: Hasher, leaf: number, ends: Uint8Array): Uint8Array {
  for (let c = 0; c < LEN; c++) {
    ends.set(hs.chain(hs.sk(leaf, c), leaf, c, 0, STEPS), 32 * c);
  }
  return hs.leafCompress(leaf, ends);
}

/**
 * Builds the full tree: 1,024 × 67 × 15 chain hashes + 1,024 × 67 secret derivations +
 * 1,024 leaf compressions + 1,023 internal nodes + the account root.
 */
export function buildTree(seeds: Seeds, onProgress?: ProgressFn): Tree {
  const skSeed = toBytes(seeds.skSeed, 32);
  const pubSeed = toBytes(seeds.pubSeed, 32);
  const hs = new Hasher(pubSeed, skSeed);
  const nodes = new Uint8Array(NODE_COUNT * 32);
  const ends = new Uint8Array(LEN * 32);
  let done = 0;
  for (let leaf = 0; leaf < LEAVES; leaf++) {
    nodes.set(computeLeaf(hs, leaf, ends), 32 * leaf);
    done += HASHES_PER_LEAF;
    if (onProgress) onProgress(done, TREE_HASH_COUNT);
  }
  for (let h = 1; h <= H_TREE; h++) {
    const prev = levelStart(h - 1);
    const cur = levelStart(h);
    const count = 1 << (H_TREE - h);
    for (let i = 0; i < count; i++) {
      const l = nodes.subarray(32 * (prev + 2 * i), 32 * (prev + 2 * i) + 32);
      const r = nodes.subarray(32 * (prev + 2 * i + 1), 32 * (prev + 2 * i + 1) + 32);
      nodes.set(hs.node(h, i, l, r), 32 * (cur + i));
    }
    done += count;
    if (onProgress) onProgress(done, TREE_HASH_COUNT);
  }
  const merkleRoot = nodes.slice(32 * (NODE_COUNT - 1));
  const root = hs.root(merkleRoot);
  done += 1;
  if (onProgress) onProgress(done, TREE_HASH_COUNT);
  return { root: toHex(root), merkleRoot: toHex(merkleRoot), pubSeed: toHex(pubSeed), nodes };
}

/**
 * Rebuilds a Tree from persisted nodes (e.g. decrypted from IndexedDB or a disk cache).
 * Recomputes every internal node from the leaves and refuses inconsistent input, so a
 * corrupted store can never produce a tree whose root differs from its leaves.
 */
export function treeFromNodes(
  pubSeedIn: BytesLike,
  nodesIn: BytesLike,
  expectedRoot?: BytesLike,
): Tree {
  const pubSeed = toBytes(pubSeedIn, 32);
  const nodes = toBytes(nodesIn, NODE_COUNT * 32).slice();
  const hs = new Hasher(pubSeed);
  for (let h = 1; h <= H_TREE; h++) {
    const prev = levelStart(h - 1);
    const cur = levelStart(h);
    for (let i = 0; i < 1 << (H_TREE - h); i++) {
      const v = hs.node(
        h,
        i,
        nodes.subarray(32 * (prev + 2 * i), 32 * (prev + 2 * i) + 32),
        nodes.subarray(32 * (prev + 2 * i + 1), 32 * (prev + 2 * i + 1) + 32),
      );
      if (!equalBytes(v, nodes.subarray(32 * (cur + i), 32 * (cur + i) + 32))) {
        throw new Error(`tree node (${h}, ${i}) is inconsistent with its children`);
      }
    }
  }
  const merkleRoot = nodes.slice(32 * (NODE_COUNT - 1));
  const root = hs.root(merkleRoot);
  if (expectedRoot !== undefined && !equalBytes(root, toBytes(expectedRoot, 32))) {
    throw new Error("tree root does not match the expected root");
  }
  return { root: toHex(root), merkleRoot: toHex(merkleRoot), pubSeed: toHex(pubSeed), nodes };
}
