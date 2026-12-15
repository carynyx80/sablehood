import {
  ADRS_TYPE,
  H,
  H_TREE,
  LEAVES,
  LEN,
  OFF_AUTH,
  OFF_CHAINS,
  OFF_PUBSEED,
  SIG_BYTES,
  STEPS,
  adrs,
  checksum,
  digits,
  toBytes,
  toHex,
  type Hex,
} from "@sablehood/wots";

// Step-by-step WOTS+ verification (Q5.7) for /proof and /offline: the same computation as `verify` in
// @sablehood/wots, keeping every intermediate value so the page can show the Merkle path. A unit test checks
// that `valid` equals `verify(...)` on all 28 published vectors.

export interface PathStep {
  height: number;
  index: number;
  /** "left" when the running node is the left child at this level. */
  side: "left" | "right";
  sibling: Hex;
  node: Hex;
}

export type Malformed = "sigLength" | "leafRange" | "leafHeader" | "digestLength" | "rootLength" | "hex";

export interface Explanation {
  valid: boolean;
  malformed: Malformed | null;
  leaf: number;
  headerLeaf: number | null;
  digits: number[];
  checksum: number;
  pubSeed: Hex | null;
  leafPk: Hex | null;
  path: PathStep[];
  merkleRoot: Hex | null;
  computedRoot: Hex | null;
  expectedRoot: Hex | null;
}

const bytesOrNull = (x: string, len?: number): Uint8Array | null => {
  try {
    const b = toBytes(x.trim());
    return len === undefined || b.length === len ? b : null;
  } catch {
    return null;
  }
};

function failed(leaf: number, malformed: Malformed, partial: Partial<Explanation> = {}): Explanation {
  return {
    valid: false,
    malformed,
    leaf,
    headerLeaf: null,
    digits: [],
    checksum: 0,
    pubSeed: null,
    leafPk: null,
    path: [],
    merkleRoot: null,
    computedRoot: null,
    expectedRoot: null,
    ...partial,
  };
}

export function explainSignature(digest: string, root: string, leaf: number, sig: string): Explanation {
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= LEAVES) return failed(leaf, "leafRange");
  const m = bytesOrNull(digest);
  const r = bytesOrNull(root);
  const s = bytesOrNull(sig);
  if (!m || !r || !s) return failed(leaf, "hex");
  if (m.length !== 32) return failed(leaf, "digestLength");
  if (r.length !== 32) return failed(leaf, "rootLength");
  if (s.length !== SIG_BYTES) return failed(leaf, "sigLength");
  const headerLeaf = new DataView(s.buffer, s.byteOffset, 4).getUint32(0, false);
  const d = digits(m);
  const base = { headerLeaf, digits: d, checksum: checksum(d), expectedRoot: toHex(r) };
  if (headerLeaf !== leaf) return failed(leaf, "leafHeader", base);

  const pubSeed = s.slice(OFF_PUBSEED, OFF_PUBSEED + 32);
  const ends: Uint8Array[] = [];
  for (let c = 0; c < LEN; c++) {
    let x: Uint8Array = s.slice(OFF_CHAINS + 32 * c, OFF_CHAINS + 32 * c + 32);
    for (let step = d[c]!; step < STEPS; step++) x = H(pubSeed, adrs({ type: ADRS_TYPE.CHAIN, leaf, chain: c, step }), x);
    ends.push(x);
  }
  let x = H(pubSeed, adrs({ type: ADRS_TYPE.LEAF_PK, leaf }), ...ends);
  const leafPk = toHex(x);
  const path: PathStep[] = [];
  let idx = leaf;
  for (let h = 0; h < H_TREE; h++) {
    const a = s.slice(OFF_AUTH + 32 * h, OFF_AUTH + 32 * h + 32);
    const left = (idx & 1) === 0;
    const node = adrs({ type: ADRS_TYPE.TREE_NODE, height: h + 1, index: idx >> 1 });
    x = left ? H(pubSeed, node, x, a) : H(pubSeed, node, a, x);
    path.push({ height: h + 1, index: idx >> 1, side: left ? "left" : "right", sibling: toHex(a), node: toHex(x) });
    idx >>= 1;
  }
  const merkleRoot = toHex(x);
  const computed = H(pubSeed, adrs({ type: ADRS_TYPE.ROOT }), x);
  const computedRoot = toHex(computed);
  return {
    ...base,
    valid: computedRoot === toHex(r),
    malformed: null,
    leaf,
    pubSeed: toHex(pubSeed),
    leafPk,
    path,
    merkleRoot,
    computedRoot,
  };
}
