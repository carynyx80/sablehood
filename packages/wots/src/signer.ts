import { LEAVES } from "./constants.js";
import { type BytesLike, type Hex, toBytes, toHex } from "./bytes.js";
import type { Ledger, LedgerEntry } from "./ledger.js";
import { deriveSeeds, type Seeds } from "./seeds.js";
import { sign, verify } from "./sign.js";
import { buildTree, type ProgressFn, type Tree } from "./tree.js";

/** Thrown when a leaf already signed a different digest (Q5.8: a leaf must never sign two digests). */
export class LeafAlreadySignedError extends Error {
  readonly root: Hex;
  readonly leaf: number;
  readonly signedDigest: Hex | null;
  constructor(root: Hex, leaf: number, signedDigest: Hex | null, message?: string) {
    super(message ?? `leaf ${leaf} of root ${root} already signed digest ${signedDigest}`);
    this.name = "LeafAlreadySignedError";
    this.root = root;
    this.leaf = leaf;
    this.signedDigest = signedDigest;
  }
}

/** Thrown when a leaf was retired by the restore rule; it can never sign. */
export class LeafRetiredError extends LeafAlreadySignedError {
  constructor(root: Hex, leaf: number) {
    super(
      root,
      leaf,
      null,
      `leaf ${leaf} of root ${root} is retired (restore rule) and can never sign`,
    );
    this.name = "LeafRetiredError";
  }
}

/** Thrown when every leaf of a root is used on chain or present in the ledger: rotate. */
export class TreeExhaustedError extends Error {
  constructor(root: Hex) {
    super(`no unused leaf left under root ${root}; rotate to a new root`);
    this.name = "TreeExhaustedError";
  }
}

/** Answers whether a leaf of this root is already consumed on chain (e.g. the vault's `isUsed(root, leaf)`). */
export type UsedOnChain = (leaf: number) => boolean | Promise<boolean>;

export interface SignerOptions {
  tree: Tree;
  skSeed: BytesLike;
  ledger: Ledger;
  /** Clock for `signedAt` (ms since epoch). Default Date.now. */
  now?: () => number;
}

export interface Signer {
  readonly root: Hex;
  /**
   * Signs digest `m` with `leaf` under the Q5.9 discipline:
   * entry with a different digest → LeafAlreadySignedError; retired → LeafRetiredError;
   * same digest → the identical signature; no entry → the entry is written (committed) before
   * the signature is returned.
   */
  signLeaf(leaf: number, m: BytesLike): Promise<Hex>;
  /** Lowest leaf that is unused on chain and absent from the ledger. Throws TreeExhaustedError if none. */
  nextLeaf(usedOnChain: UsedOnChain): Promise<number>;
  /** Picks `nextLeaf` and signs with it. */
  signNext(m: BytesLike, usedOnChain: UsedOnChain): Promise<{ leaf: number; sig: Hex }>;
  /** Records the tx hash a signed leaf was broadcast in. */
  markBroadcast(leaf: number, txHash: Hex): Promise<void>;
  /**
   * The "Signed, not confirmed" tray: ledger entries with a digest whose leaf is not used on chain.
   * The only allowed action for these is to resend the exact same transaction.
   */
  unconfirmed(usedOnChain: UsedOnChain): Promise<LedgerEntry[]>;
  /** Restore rule; see `retireForRestore`. */
  retireForRestore(highestUsedOnChain: number | null): Promise<number>;
}

function checkLeaf(leaf: number): void {
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= LEAVES)
    throw new RangeError("leaf out of range (0..1023)");
}

/**
 * Restore rule (Q5.9): after restoring from the mnemonic on a device with no ledger, mark every leaf
 * ≤ highestUsedOnChain + 16 as retired. `highestUsedOnChain = null` means no leaf of this root has been
 * used on chain; leaves 0..15 are then retired. Existing ledger entries are never overwritten.
 * Returns the number of leaves newly retired. The caller must then prompt the user to rotate.
 */
export async function retireForRestore(
  ledger: Ledger,
  root: Hex,
  highestUsedOnChain: number | null,
  now: () => number = Date.now,
): Promise<number> {
  if (highestUsedOnChain !== null) checkLeaf(highestUsedOnChain);
  const last = Math.min(LEAVES - 1, (highestUsedOnChain ?? -1) + 16);
  let n = 0;
  const r = root.toLowerCase() as Hex;
  for (let leaf = 0; leaf <= last; leaf++) {
    const prev = await ledger.claim({
      root: r,
      leaf,
      digest: null,
      signedAt: now(),
      retired: true,
    });
    if (!prev) n++;
  }
  return n;
}

export function createSigner(opts: SignerOptions): Signer {
  const { tree, ledger } = opts;
  const skSeed = toBytes(opts.skSeed, 32);
  const now = opts.now ?? Date.now;
  const root = tree.root.toLowerCase() as Hex;
  // Serialises signer operations inside this context; the ledger's atomic claim covers other contexts.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const check = (e: LedgerEntry, leaf: number, digest: Hex): void => {
    if (e.retired || e.digest === null) throw new LeafRetiredError(root, leaf);
    if (e.digest.toLowerCase() !== digest) throw new LeafAlreadySignedError(root, leaf, e.digest);
  };

  const signLeafUnlocked = async (leaf: number, m: BytesLike): Promise<Hex> => {
    checkLeaf(leaf);
    const digest = toHex(toBytes(m, 32));
    const existing = await ledger.get(root, leaf);
    if (existing) check(existing, leaf, digest);
    const sig = sign(tree, skSeed, leaf, digest);
    if (!verify(digest, root, leaf, sig)) {
      throw new Error(
        "signature does not verify against the tree root: skSeed does not belong to this tree",
      );
    }
    if (!existing) {
      const prev = await ledger.claim({ root, leaf, digest, signedAt: now() });
      if (prev) check(prev, leaf, digest);
    }
    return sig;
  };

  const nextLeafUnlocked = async (usedOnChain: UsedOnChain): Promise<number> => {
    const taken = new Set((await ledger.list(root)).map((e) => e.leaf));
    for (let leaf = 0; leaf < LEAVES; leaf++) {
      if (taken.has(leaf)) continue;
      if (await usedOnChain(leaf)) continue;
      return leaf;
    }
    throw new TreeExhaustedError(root);
  };

  return {
    root,
    signLeaf: (leaf, m) => serial(() => signLeafUnlocked(leaf, m)),
    nextLeaf: (usedOnChain) => serial(() => nextLeafUnlocked(usedOnChain)),
    signNext: (m, usedOnChain) =>
      serial(async () => {
        const leaf = await nextLeafUnlocked(usedOnChain);
        return { leaf, sig: await signLeafUnlocked(leaf, m) };
      }),
    markBroadcast: (leaf, txHash) =>
      serial(async () => {
        checkLeaf(leaf);
        await ledger.setTxHash(root, leaf, txHash);
      }),
    unconfirmed: (usedOnChain) =>
      serial(async () => {
        const out: LedgerEntry[] = [];
        for (const e of await ledger.list(root)) {
          if (e.digest !== null && !e.retired && !(await usedOnChain(e.leaf))) out.push(e);
        }
        return out;
      }),
    retireForRestore: (highestUsedOnChain) =>
      serial(() => retireForRestore(ledger, root, highestUsedOnChain, now)),
  };
}

export interface EpochDiscoveryOptions {
  master: BytesLike;
  chainId: bigint | number;
  /** Contract the tree is bound to (vault, or perps for margin accounts). */
  vault: BytesLike;
  /** `rootOf(account)` read from chain. */
  onChainRoot: Hex;
  /** Highest epoch to try (inclusive). Default 255. */
  maxEpoch?: number;
  /** Tree builder; pass a Web Worker based builder in the browser. Default: buildTree on this thread. */
  build?: (seeds: Seeds, onProgress?: ProgressFn) => Tree | Promise<Tree>;
  /** Called before each epoch is tried. */
  onEpoch?: (epoch: number) => void;
  onProgress?: ProgressFn;
}

export interface EpochDiscoveryResult {
  epoch: number;
  seeds: Seeds;
  tree: Tree;
}

/**
 * Epoch discovery on restore (Q5.9): derive roots for epoch 0..255 until one equals the on-chain
 * root. Returns null if none matches — this mnemonic does not control the account's current root.
 */
export async function discoverEpoch(
  o: EpochDiscoveryOptions,
): Promise<EpochDiscoveryResult | null> {
  const maxEpoch = o.maxEpoch ?? 255;
  if (!Number.isInteger(maxEpoch) || maxEpoch < 0 || maxEpoch > 255)
    throw new RangeError("maxEpoch must be 0..255");
  const target = toHex(toBytes(o.onChainRoot, 32));
  const build = o.build ?? buildTree;
  for (let epoch = 0; epoch <= maxEpoch; epoch++) {
    o.onEpoch?.(epoch);
    const seeds = deriveSeeds(o.master, o.chainId, o.vault, epoch);
    const tree = await build(seeds, o.onProgress);
    if (tree.root.toLowerCase() === target) return { epoch, seeds, tree };
  }
  return null;
}
