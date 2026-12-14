import type { Hex } from "./bytes.js";

/**
 * One row of the signing ledger (Q5.9): ledger(rootHex, leaf) → digestHex, signedAt, txHash?.
 * A leaf retired by the restore rule has `retired: true` and `digest: null`; it can never sign.
 */
export interface LedgerEntry {
  root: Hex;
  leaf: number;
  digest: Hex | null;
  signedAt: number;
  txHash?: Hex;
  retired?: boolean;
}

export interface Ledger {
  /**
   * Atomic insert-if-absent. If an entry for (entry.root, entry.leaf) exists it is returned
   * unchanged and nothing is written; otherwise `entry` is stored durably and `undefined`
   * is returned only after the write has committed.
   */
  claim(entry: LedgerEntry): Promise<LedgerEntry | undefined>;
  get(root: Hex, leaf: number): Promise<LedgerEntry | undefined>;
  /** All entries for a root, ordered by leaf. */
  list(root: Hex): Promise<LedgerEntry[]>;
  /** Records the transaction hash a signed entry was broadcast in. Never changes the digest. */
  setTxHash(root: Hex, leaf: number, txHash: Hex): Promise<void>;
}

const norm = (h: Hex): Hex => h.toLowerCase() as Hex;

/** In-memory ledger for Node, tests and the CLI. Not persistent. */
export class MemoryLedger implements Ledger {
  private readonly rows = new Map<string, LedgerEntry>();

  private key(root: Hex, leaf: number): string {
    return `${norm(root)}:${leaf}`;
  }

  async claim(entry: LedgerEntry): Promise<LedgerEntry | undefined> {
    const k = this.key(entry.root, entry.leaf);
    const prev = this.rows.get(k);
    if (prev) return { ...prev };
    this.rows.set(k, { ...entry, root: norm(entry.root) });
    return undefined;
  }

  async get(root: Hex, leaf: number): Promise<LedgerEntry | undefined> {
    const e = this.rows.get(this.key(root, leaf));
    return e ? { ...e } : undefined;
  }

  async list(root: Hex): Promise<LedgerEntry[]> {
    const r = norm(root);
    return [...this.rows.values()]
      .filter((e) => e.root === r)
      .sort((a, b) => a.leaf - b.leaf)
      .map((e) => ({ ...e }));
  }

  async setTxHash(root: Hex, leaf: number, txHash: Hex): Promise<void> {
    const k = this.key(root, leaf);
    const e = this.rows.get(k);
    if (!e || e.digest === null) throw new Error("no signed ledger entry for this leaf");
    this.rows.set(k, { ...e, txHash: norm(txHash) });
  }
}

export interface IndexedDbLedgerOptions {
  /** Database name. Default "sablehold-wots". */
  dbName?: string;
  /** IDBFactory to use. Default globalThis.indexedDB. */
  factory?: IDBFactory;
}

const STORE = "ledger";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/**
 * IndexedDB ledger for the browser. Store "ledger", key [root, leaf], index "byRoot".
 * `claim` runs get + add inside one readwrite transaction (IndexedDB serialises overlapping
 * readwrite transactions on a store, so two tabs cannot both claim a leaf) and resolves only
 * after the transaction has completed (durability "strict" where supported).
 */
export class IndexedDbLedger implements Ledger {
  private dbp: Promise<IDBDatabase> | undefined;
  private readonly dbName: string;
  private readonly factory: IDBFactory | undefined;

  constructor(opts: IndexedDbLedgerOptions = {}) {
    this.dbName = opts.dbName ?? "sablehold-wots";
    this.factory = opts.factory ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      const f = this.factory;
      if (!f) return Promise.reject(new Error("IndexedDB is not available in this environment"));
      this.dbp = new Promise((resolve, reject) => {
        const open = f.open(this.dbName, 1);
        open.onupgradeneeded = () => {
          const store = open.result.createObjectStore(STORE, { keyPath: ["root", "leaf"] });
          store.createIndex("byRoot", "root", { unique: false });
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
    }
    return this.dbp;
  }

  private async tx(mode: IDBTransactionMode): Promise<IDBTransaction> {
    const db = await this.db();
    return mode === "readwrite"
      ? db.transaction(STORE, mode, { durability: "strict" })
      : db.transaction(STORE, mode);
  }

  async claim(entry: LedgerEntry): Promise<LedgerEntry | undefined> {
    const row: LedgerEntry = { ...entry, root: norm(entry.root) };
    const tx = await this.tx("readwrite");
    const store = tx.objectStore(STORE);
    const committed = done(tx);
    let prev: LedgerEntry | undefined;
    const g = store.get([row.root, row.leaf]);
    // The add is issued from the success callback so it stays inside the same transaction.
    g.onsuccess = () => {
      prev = g.result as LedgerEntry | undefined;
      if (!prev) store.add(row);
    };
    await committed;
    return prev;
  }

  async get(root: Hex, leaf: number): Promise<LedgerEntry | undefined> {
    const tx = await this.tx("readonly");
    return (await req(tx.objectStore(STORE).get([norm(root), leaf]))) as LedgerEntry | undefined;
  }

  async list(root: Hex): Promise<LedgerEntry[]> {
    const tx = await this.tx("readonly");
    const rows = (await req(
      tx.objectStore(STORE).index("byRoot").getAll(norm(root)),
    )) as LedgerEntry[];
    return rows.sort((a, b) => a.leaf - b.leaf);
  }

  async setTxHash(root: Hex, leaf: number, txHash: Hex): Promise<void> {
    const tx = await this.tx("readwrite");
    const store = tx.objectStore(STORE);
    const committed = done(tx);
    let found = false;
    const g = store.get([norm(root), leaf]);
    g.onsuccess = () => {
      const prev = g.result as LedgerEntry | undefined;
      if (prev && prev.digest !== null) {
        found = true;
        store.put({ ...prev, txHash: norm(txHash) });
      }
    };
    await committed;
    if (!found) throw new Error("no signed ledger entry for this leaf");
  }

  /** Closes the database connection. */
  async close(): Promise<void> {
    if (this.dbp) (await this.dbp).close();
    this.dbp = undefined;
  }
}
