import type { Address, Hex } from "viem";
import type { Backup } from "@sablehood/wots";

// What this device keeps for a vault account (localStorage, per chain / vault / account):
//  - the Q5.9 backup: the master secret M encrypted with AES-256-GCM under scrypt(password), never M itself;
//  - the epoch and root it belongs to (public values).
// The mnemonic is never stored. The tree is rebuilt in a Web Worker after unlocking, so nothing derived from M
// is stored in the clear.

export interface KeyRecord {
  v: 1;
  backup: Backup;
  epoch: number;
  root: Hex;
  savedAt: number;
}

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const prefix = "vault:key:";
const keyFor = (scope: string) => `${prefix}${scope}`;

const isHex = (v: unknown, bytes?: number): v is Hex =>
  typeof v === "string" && (bytes ? new RegExp(`^0x[0-9a-f]{${bytes * 2}}$`, "i") : /^0x[0-9a-f]*$/i).test(v);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Validates a backup file (Q5.9 shape). Returns null when anything is off, never a partial object. */
export function parseBackup(value: unknown): Backup | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Record<string, unknown>;
  if (b.v !== 1 || b.kdf !== "scrypt") return null;
  if (!isInt(b.N, 2, 1 << 20) || !isInt(b.r, 1, 32) || !isInt(b.p, 1, 16)) return null;
  if (!isHex(b.salt, 16) || !isHex(b.iv, 12) || !isHex(b.ct, 48)) return null;
  if (!isHex(b.account, 20) || !isHex(b.vault, 20) || !isInt(b.chainId, 1, Number.MAX_SAFE_INTEGER)) return null;
  return { v: 1, kdf: "scrypt", N: b.N, r: b.r, p: b.p, salt: b.salt, iv: b.iv, ct: b.ct, account: b.account, chainId: b.chainId, vault: b.vault };
}

/** Parses the text of a backup file; null on bad JSON or bad shape. */
export function parseBackupText(text: string): Backup | null {
  try {
    return parseBackup(JSON.parse(text));
  } catch {
    return null;
  }
}

/** True when a backup was made for this chain, vault and account. */
export function backupMatches(b: Backup, chainId: number, vault: Address, account: Address): boolean {
  return b.chainId === chainId && b.vault.toLowerCase() === vault.toLowerCase() && b.account.toLowerCase() === account.toLowerCase();
}

export function loadKey(store: KeyValueStore, scope: string): KeyRecord | null {
  const raw = store.getItem(keyFor(scope));
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<KeyRecord>;
    const backup = parseBackup(r.backup);
    if (r.v !== 1 || !backup || !isInt(r.epoch, 0, 255) || !isHex(r.root, 32)) return null;
    return { v: 1, backup, epoch: r.epoch, root: r.root.toLowerCase() as Hex, savedAt: Number(r.savedAt) || 0 };
  } catch {
    return null;
  }
}

export function saveKey(store: KeyValueStore, scope: string, rec: Omit<KeyRecord, "v" | "savedAt">, now = Date.now()): KeyRecord {
  const full: KeyRecord = { v: 1, ...rec, root: rec.root.toLowerCase() as Hex, savedAt: now };
  store.setItem(keyFor(scope), JSON.stringify(full));
  return full;
}

export function removeKey(store: KeyValueStore, scope: string): void {
  store.removeItem(keyFor(scope));
}

/** File name for a downloaded backup: chain, short account, epoch. */
export function backupFileName(b: Backup, epoch: number): string {
  return `vault-key-${b.chainId}-${b.account.slice(2, 8).toLowerCase()}-epoch${epoch}.json`;
}
