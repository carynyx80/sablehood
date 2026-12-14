// Postgres implementation of IndexerStore (Drizzle). Same semantics as MemoryStore.
import { and, arrayOverlaps, asc, eq, gt, inArray, lt, desc, gte } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Db } from "./db";
import { chainEvents, indexerBlocks, indexerState, PROJECTION_TABLES, type ProjectionTable } from "./schema";
import type { IndexerStore, StoreTx } from "./store";
import { parseKeyRef, type StoredEvent } from "./projections";

type AnyTable = PgTable & { key: never } & Record<string, unknown>;
const T = (name: ProjectionTable) => PROJECTION_TABLES[name] as unknown as AnyTable;

const toStored = (r: typeof chainEvents.$inferSelect): StoredEvent => ({
  chainId: r.chainId,
  blockNumber: r.blockNumber,
  blockHash: r.blockHash,
  blockTime: r.blockTime,
  txHash: r.txHash,
  logIndex: r.logIndex,
  address: r.address,
  contract: r.contract,
  event: r.event,
  args: r.args as Record<string, unknown>,
  keys: r.keys,
});

export class PgStore implements IndexerStore {
  constructor(private readonly db: Db) {}

  async tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (q) => fn(view(q as unknown as Db)));
  }
}

function view(q: Db): StoreTx {
  return {
    getState: async (chainId) => {
      const [r] = await q.select().from(indexerState).where(eq(indexerState.chainId, chainId));
      return r ? { cursorBlock: r.cursorBlock, cursorHash: r.cursorHash, headBlock: r.headBlock } : null;
    },
    setState: async (chainId, s) => {
      const row = { chainId, cursorBlock: s.cursorBlock, cursorHash: s.cursorHash, headBlock: s.headBlock, updatedAt: new Date() };
      await q.insert(indexerState).values(row).onConflictDoUpdate({ target: indexerState.chainId, set: row });
    },
    insertEvents: async (evs) => {
      if (!evs.length) return [];
      const rows = await q
        .insert(chainEvents)
        .values(evs.map((e) => ({ ...e })))
        .onConflictDoNothing()
        .returning({ txHash: chainEvents.txHash, logIndex: chainEvents.logIndex });
      const fresh = new Set(rows.map((r) => `${r.txHash}:${r.logIndex}`));
      return evs.filter((e) => fresh.has(`${e.txHash}:${e.logIndex}`));
    },
    eventsAbove: async (chainId, block) =>
      (
        await q
          .select()
          .from(chainEvents)
          .where(and(eq(chainEvents.chainId, chainId), gt(chainEvents.blockNumber, block)))
          .orderBy(asc(chainEvents.blockNumber), asc(chainEvents.logIndex))
      ).map(toStored),
    deleteEventsAbove: async (chainId, block) => {
      await q.delete(chainEvents).where(and(eq(chainEvents.chainId, chainId), gt(chainEvents.blockNumber, block)));
    },
    eventsWithRefs: async (chainId, refs) =>
      (
        await q
          .select()
          .from(chainEvents)
          .where(and(eq(chainEvents.chainId, chainId), arrayOverlaps(chainEvents.keys, refs)))
          .orderBy(asc(chainEvents.blockNumber), asc(chainEvents.logIndex))
      ).map(toStored),
    deleteRefs: async (refs) => {
      const byTable = new Map<ProjectionTable, string[]>();
      for (const r of refs) {
        const { table, key } = parseKeyRef(r);
        byTable.set(table, [...(byTable.get(table) ?? []), key]);
      }
      for (const [table, keys] of byTable) {
        const t = T(table);
        await q.delete(t).where(inArray((t as unknown as { key: never }).key, keys));
      }
    },
    apply: async (ops) => {
      for (const op of ops) {
        const t = T(op.table);
        const keyCol = (t as unknown as { key: never }).key;
        if (op.kind === "upsert") {
          const row = { key: op.key, ...op.row };
          await q.insert(t).values(row as never).onConflictDoUpdate({ target: keyCol, set: row as never });
        } else {
          await q.update(t).set(op.patch as never).where(eq(keyCol, op.key as never));
        }
      }
    },
    findKey: async (table, where) => {
      const t = T(table) as unknown as Record<string, never>;
      const conds = Object.entries(where).map(([c, v]) => eq(t[c]!, v as never));
      const [r] = await q
        .select({ key: (t as unknown as { key: never }).key })
        .from(T(table))
        .where(and(...conds))
        .limit(1);
      return (r as { key?: string } | undefined)?.key ?? null;
    },
    putBlocks: async (chainId, blocks) => {
      for (const b of blocks) {
        await q
          .insert(indexerBlocks)
          .values({ chainId, number: b.number, hash: b.hash })
          .onConflictDoUpdate({ target: [indexerBlocks.chainId, indexerBlocks.number], set: { hash: b.hash } });
      }
    },
    blocksFrom: async (chainId, from) =>
      (
        await q
          .select({ number: indexerBlocks.number, hash: indexerBlocks.hash })
          .from(indexerBlocks)
          .where(and(eq(indexerBlocks.chainId, chainId), gte(indexerBlocks.number, from)))
          .orderBy(desc(indexerBlocks.number))
      ),
    deleteBlocksAbove: async (chainId, block) => {
      await q.delete(indexerBlocks).where(and(eq(indexerBlocks.chainId, chainId), gt(indexerBlocks.number, block)));
    },
    pruneBlocksBelow: async (chainId, block) => {
      await q.delete(indexerBlocks).where(and(eq(indexerBlocks.chainId, chainId), lt(indexerBlocks.number, block)));
    },
    wipe: async (chainId) => {
      await q.delete(chainEvents).where(eq(chainEvents.chainId, chainId));
      await q.delete(indexerBlocks).where(eq(indexerBlocks.chainId, chainId));
      await q.delete(indexerState).where(eq(indexerState.chainId, chainId));
      for (const name of Object.keys(PROJECTION_TABLES) as ProjectionTable[]) {
        const t = T(name) as unknown as Record<string, never>;
        await q.delete(T(name)).where(eq(t.chainId!, chainId as never));
      }
    },
  };
}
