// Storage interface used by the indexer engine, plus an in-memory implementation (tests and dry runs).
// The Postgres implementation is in pg-store.ts. Both must behave identically; the engine tests run
// against the in-memory store and the integration test against Postgres.
import type { Op, ProjectionCtx, StoredEvent } from "./projections";
import { parseKeyRef } from "./projections";
import type { ProjectionTable } from "./schema";

export interface IndexerCursor {
  cursorBlock: number;
  cursorHash: string | null;
  headBlock: number | null;
}

export interface StoreTx extends ProjectionCtx {
  getState(chainId: number): Promise<IndexerCursor | null>;
  setState(chainId: number, s: IndexerCursor): Promise<void>;
  /** Insert events; returns those that were not already stored (idempotency: (chainId, txHash, logIndex)). */
  insertEvents(events: StoredEvent[]): Promise<StoredEvent[]>;
  eventsAbove(chainId: number, block: number): Promise<StoredEvent[]>;
  deleteEventsAbove(chainId: number, block: number): Promise<void>;
  /** Events touching any of `refs`, in chain order (blockNumber, logIndex). */
  eventsWithRefs(chainId: number, refs: string[]): Promise<StoredEvent[]>;
  deleteRefs(refs: string[]): Promise<void>;
  apply(ops: Op[]): Promise<void>;
  putBlocks(chainId: number, blocks: { number: number; hash: string }[]): Promise<void>;
  /** Stored block hashes with number >= `from`, highest first. */
  blocksFrom(chainId: number, from: number): Promise<{ number: number; hash: string }[]>;
  deleteBlocksAbove(chainId: number, block: number): Promise<void>;
  pruneBlocksBelow(chainId: number, block: number): Promise<void>;
  /** Remove everything indexed for the chain (reindex). */
  wipe(chainId: number): Promise<void>;
}

export interface IndexerStore {
  /** Run `fn` atomically. */
  tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T>;
}

const order = (a: StoredEvent, b: StoredEvent) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex;

/** In-memory store. `tx` snapshots state and restores it if `fn` throws, so atomicity matches Postgres. */
export class MemoryStore implements IndexerStore {
  state = new Map<number, IndexerCursor>();
  events = new Map<string, StoredEvent>();
  blocks = new Map<string, { chainId: number; number: number; hash: string }>();
  tables = new Map<ProjectionTable, Map<string, Record<string, unknown>>>();

  table(name: ProjectionTable): Map<string, Record<string, unknown>> {
    let t = this.tables.get(name);
    if (!t) this.tables.set(name, (t = new Map()));
    return t;
  }

  rows(name: ProjectionTable): Record<string, unknown>[] {
    return [...this.table(name).values()];
  }

  private snapshot() {
    return {
      state: new Map(this.state),
      events: new Map(this.events),
      blocks: new Map(this.blocks),
      tables: new Map([...this.tables].map(([k, v]) => [k, new Map([...v].map(([kk, vv]) => [kk, { ...vv }]))])),
    };
  }

  async tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> {
    const snap = this.snapshot();
    try {
      return await fn(this.view());
    } catch (e) {
      this.state = snap.state;
      this.events = snap.events;
      this.blocks = snap.blocks;
      this.tables = snap.tables;
      throw e;
    }
  }

  private view(): StoreTx {
    const evKey = (e: { chainId: number; txHash: string; logIndex: number }) => `${e.chainId}:${e.txHash}:${e.logIndex}`;
    return {
      getState: async (c) => this.state.get(c) ?? null,
      setState: async (c, s) => void this.state.set(c, { ...s }),
      insertEvents: async (evs) => {
        const fresh: StoredEvent[] = [];
        for (const e of evs) {
          const id = evKey(e);
          if (this.events.has(id)) continue;
          this.events.set(id, structuredClone(e));
          fresh.push(e);
        }
        return fresh;
      },
      eventsAbove: async (c, blk) => [...this.events.values()].filter((e) => e.chainId === c && e.blockNumber > blk).sort(order),
      deleteEventsAbove: async (c, blk) => {
        for (const [id, e] of this.events) if (e.chainId === c && e.blockNumber > blk) this.events.delete(id);
      },
      eventsWithRefs: async (c, refs) => {
        const set = new Set(refs);
        return [...this.events.values()].filter((e) => e.chainId === c && e.keys.some((k) => set.has(k))).sort(order);
      },
      deleteRefs: async (refs) => {
        for (const r of refs) {
          const { table, key } = parseKeyRef(r);
          this.table(table).delete(key);
        }
      },
      apply: async (ops) => {
        for (const op of ops) {
          const t = this.table(op.table);
          if (op.kind === "upsert") t.set(op.key, { key: op.key, ...op.row });
          else {
            const prev = t.get(op.key);
            if (prev) t.set(op.key, { ...prev, ...op.patch });
          }
        }
      },
      findKey: async (table, where) => {
        for (const [key, row] of this.table(table)) {
          if (Object.entries(where).every(([c, v]) => row[c] === v)) return key;
        }
        return null;
      },
      putBlocks: async (c, bs) => {
        for (const x of bs) this.blocks.set(`${c}:${x.number}`, { chainId: c, number: x.number, hash: x.hash });
      },
      blocksFrom: async (c, from) =>
        [...this.blocks.values()]
          .filter((x) => x.chainId === c && x.number >= from)
          .sort((a, b) => b.number - a.number)
          .map(({ number, hash }) => ({ number, hash })),
      deleteBlocksAbove: async (c, blk) => {
        for (const [id, x] of this.blocks) if (x.chainId === c && x.number > blk) this.blocks.delete(id);
      },
      pruneBlocksBelow: async (c, blk) => {
        for (const [id, x] of this.blocks) if (x.chainId === c && x.number < blk) this.blocks.delete(id);
      },
      wipe: async (c) => {
        this.state.delete(c);
        for (const [id, e] of this.events) if (e.chainId === c) this.events.delete(id);
        for (const [id, x] of this.blocks) if (x.chainId === c) this.blocks.delete(id);
        for (const t of this.tables.values()) for (const [k, row] of t) if (row.chainId === c) t.delete(k);
      },
    };
  }
}
