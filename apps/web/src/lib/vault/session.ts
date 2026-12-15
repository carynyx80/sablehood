import type { Address, Hex } from "viem";
import { deriveSeeds, discoverEpoch, mnemonic, vault as backupCrypto, type Backup, type ProgressFn, type Seeds, type Tree } from "@sablehood/wots";

// An unlocked key lives only in memory (a React ref): the master secret, the seeds for the current epoch and
// the tree. Nothing here writes to storage.

export type BuildTree = (seeds: Seeds, onProgress?: ProgressFn) => Promise<Tree>;

export interface UnlockedKey {
  master: Uint8Array;
  epoch: number;
  seeds: Seeds;
  tree: Tree;
}

export interface KeyContext {
  chainId: number;
  vault: Address;
  account: Address;
}

export async function deriveKey(master: Uint8Array, ctx: KeyContext, epoch: number, build: BuildTree, onProgress?: ProgressFn): Promise<UnlockedKey> {
  const seeds = deriveSeeds(master, ctx.chainId, ctx.vault, epoch);
  const tree = await build(seeds, onProgress);
  return { master, epoch, seeds, tree };
}

/** Master secret from a typed mnemonic; throws with the library's message when invalid. */
export const masterFromMnemonic = (phrase: string): Uint8Array => mnemonic.toEntropy(phrase);

export interface EncryptOpts {
  N?: number;
  onProgress?: (f: number) => void;
}

export function encryptMaster(master: Uint8Array, password: string, ctx: KeyContext, opts: EncryptOpts = {}): Promise<Backup> {
  return backupCrypto.encrypt(master, password, { account: ctx.account, chainId: ctx.chainId, vault: ctx.vault }, opts);
}

export function decryptMaster(b: Backup, password: string, onProgress?: (f: number) => void): Promise<Uint8Array> {
  return backupCrypto.decrypt(b, password, onProgress ? { onProgress } : {});
}

/**
 * Finds the epoch whose root equals the account's root on chain (Q5.9 epoch discovery).
 * Returns null when this master secret does not control that root.
 */
export async function findEpoch(
  master: Uint8Array,
  ctx: KeyContext,
  onChainRoot: Hex,
  build: BuildTree,
  opts: { maxEpoch?: number; onEpoch?: (e: number) => void; onProgress?: ProgressFn } = {},
): Promise<UnlockedKey | null> {
  const r = await discoverEpoch({
    master,
    chainId: ctx.chainId,
    vault: ctx.vault,
    onChainRoot,
    build,
    ...(opts.maxEpoch !== undefined ? { maxEpoch: opts.maxEpoch } : {}),
    ...(opts.onEpoch ? { onEpoch: opts.onEpoch } : {}),
    ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
  });
  return r ? { master, epoch: r.epoch, seeds: r.seeds, tree: r.tree } : null;
}

/** Overwrites the master secret in memory when a key is locked or the page is left. */
export function wipe(k: UnlockedKey | null): void {
  k?.master.fill(0);
}
