import type { Address, Hex } from "viem";
import type { KeyValueStore } from "./keystore";

// "Signed, not confirmed" (Q5.9): the exact transaction each one-time signature went into, kept so the only
// allowed follow-up is resending it unchanged. Signatures are not secret once they are meant for the chain,
// and each one is bound to this account, root, leaf and the exact action.

export type SignedAction = "withdraw" | "rotate" | "cancel";

export interface SignedTx {
  root: Hex;
  leaf: number;
  action: SignedAction;
  digest: Hex;
  to: Address;
  data: Hex;
  value: string;
  createdAt: number;
  txHash?: Hex;
}

const keyFor = (scope: string) => `vault:signed:${scope}`;

export function listSigned(store: KeyValueStore, scope: string): SignedTx[] {
  try {
    const raw = store.getItem(keyFor(scope));
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v as SignedTx[]).filter((t) => typeof t?.data === "string" && Number.isInteger(t?.leaf)) : [];
  } catch {
    return [];
  }
}

const same = (a: Pick<SignedTx, "root" | "leaf">, b: Pick<SignedTx, "root" | "leaf">) =>
  a.root.toLowerCase() === b.root.toLowerCase() && a.leaf === b.leaf;

/** Records a signed transaction before it is broadcast. An existing record for the same (root, leaf) is kept. */
export function recordSigned(store: KeyValueStore, scope: string, tx: SignedTx): SignedTx {
  const all = listSigned(store, scope);
  const prev = all.find((t) => same(t, tx));
  if (prev) return prev;
  store.setItem(keyFor(scope), JSON.stringify([...all, { ...tx, root: tx.root.toLowerCase() }]));
  return tx;
}

export function markSent(store: KeyValueStore, scope: string, root: Hex, leaf: number, txHash: Hex): void {
  const all = listSigned(store, scope).map((t) => (same(t, { root, leaf }) ? { ...t, txHash } : t));
  store.setItem(keyFor(scope), JSON.stringify(all));
}

/**
 * The tray: records whose leaf is not used on chain yet. `isUsed(root, leaf)` answers from the latest agreed read.
 * Records whose leaf has landed are dropped from storage.
 */
export function unconfirmed(store: KeyValueStore, scope: string, isUsed: (root: Hex, leaf: number) => boolean): SignedTx[] {
  const all = listSigned(store, scope);
  const open = all.filter((t) => !isUsed(t.root, t.leaf));
  if (open.length !== all.length) store.setItem(keyFor(scope), JSON.stringify(open));
  return open;
}
