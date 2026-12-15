// Indexer engine: fetch logs for the configured contracts in block ranges, decode, store and project them
// atomically per batch; detect reorgs inside the provisional window and roll back.
//
// Reorg handling: every processed batch stores the hash of its last block and of every block that had
// logs. Before each batch the stored hash at the cursor is compared with the chain. On a mismatch the
// engine walks the stored hashes downwards and rolls back to the highest block whose hash still matches
// (a block hash commits to all its ancestors, so everything at or below it is unchanged).
import { decodeEventLog, type Abi, type Hex } from "viem";
import type { Logger } from "./kit/log";
import { errorMessage } from "./kit/log";
import { project, refsOf, type DecodedEvent, type Op, type StoredEvent } from "./projections";
import type { IndexerStore, StoreTx } from "./store";

export interface RawLog {
  address: string;
  blockNumber: number;
  blockHash: string;
  transactionHash: string;
  logIndex: number;
  topics: Hex[];
  data: Hex;
}

/** What the engine needs from the chain (viem implementation in chain.ts; fakes in tests). */
export interface ChainSource {
  head(): Promise<number>;
  /** Hash of the canonical block at `n`, or null if the chain is shorter. */
  blockHash(n: number): Promise<string | null>;
  blockTime(n: number): Promise<number>;
  logs(addresses: string[], from: number, to: number): Promise<RawLog[]>;
}

export interface IndexedContract {
  name: string;
  address: string;
  abi: Abi;
}

export interface EngineOptions {
  chainId: number;
  store: IndexerStore;
  chain: ChainSource;
  contracts: IndexedContract[];
  startBlock: number;
  /** provisional window (blocks): hashes are kept this deep for reorg detection */
  window?: number;
  batchSize?: number;
  log: Logger;
}

export interface StepResult {
  head: number;
  from?: number;
  to?: number;
  events: number;
  reorg?: { ancestor: number; removedEvents: number; deep: boolean };
}

export const PROVISIONAL_WINDOW = 64;

const jsonSafe = (v: unknown): unknown => {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string") return /^0x[0-9a-fA-F]*$/.test(v) ? v.toLowerCase() : v;
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonSafe(x)]));
  return v;
};

export class IndexerEngine {
  readonly window: number;
  readonly batchSize: number;
  private readonly byAddress = new Map<string, IndexedContract>();
  stats = { batches: 0, events: 0, reorgs: 0, lastError: null as string | null, lastBatchAt: null as string | null };

  constructor(private readonly o: EngineOptions) {
    this.window = o.window ?? PROVISIONAL_WINDOW;
    this.batchSize = o.batchSize ?? 2_000;
    for (const c of o.contracts) this.byAddress.set(c.address.toLowerCase(), c);
  }

  get addresses(): string[] {
    return [...this.byAddress.keys()];
  }

  decode(log: RawLog, blockTime: number): DecodedEvent | null {
    const c = this.byAddress.get(log.address.toLowerCase());
    if (!c) return null;
    let decoded: { eventName: string; args: unknown };
    try {
      decoded = decodeEventLog({ abi: c.abi, topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true }) as {
        eventName: string;
        args: unknown;
      };
    } catch {
      return null; // not an event of this ABI (or a provisional ABI that does not match yet)
    }
    return {
      chainId: this.o.chainId,
      blockNumber: log.blockNumber,
      blockHash: log.blockHash.toLowerCase(),
      blockTime,
      txHash: log.transactionHash.toLowerCase(),
      logIndex: log.logIndex,
      address: log.address.toLowerCase(),
      contract: c.name,
      event: decoded.eventName,
      args: jsonSafe(decoded.args ?? {}) as Record<string, unknown>,
    };
  }

  /** One unit of work: reorg check, then at most one batch. */
  async step(): Promise<StepResult> {
    const { chain, store, chainId } = this.o;
    const head = await chain.head();
    const state = await store.tx((t) => t.getState(chainId));
    let cursor = state?.cursorBlock ?? this.o.startBlock - 1;

    if (state?.cursorHash && cursor >= this.o.startBlock) {
      const canonical = await chain.blockHash(cursor);
      if (canonical?.toLowerCase() !== state.cursorHash) {
        const reorg = await this.rollback(cursor, head);
        return { head, events: 0, reorg };
      }
    }

    const from = cursor + 1;
    if (from > head) {
      await store.tx((t) => t.setState(chainId, { cursorBlock: cursor, cursorHash: state?.cursorHash ?? null, headBlock: head }));
      return { head, events: 0 };
    }
    const to = Math.min(head, from + this.batchSize - 1);

    const toHash = await chain.blockHash(to);
    const logs = await chain.logs(this.addresses, from, to);
    const toHashAfter = await chain.blockHash(to);
    if (!toHash || toHash !== toHashAfter || logs.some((l) => l.blockNumber === to && l.blockHash.toLowerCase() !== toHash.toLowerCase())) {
      throw new Error(`block ${to} changed while fetching logs; retrying`);
    }

    const times = new Map<number, number>();
    for (const bn of new Set(logs.map((l) => l.blockNumber))) times.set(bn, await chain.blockTime(bn));
    const decoded = logs
      .sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex)
      .map((l) => this.decode(l, times.get(l.blockNumber)!))
      .filter((e): e is DecodedEvent => e !== null);

    const blocks = new Map<number, string>();
    for (const l of logs) blocks.set(l.blockNumber, l.blockHash.toLowerCase());
    blocks.set(to, toHash.toLowerCase());

    let count = 0;
    await store.tx(async (t) => {
      for (const ev of decoded) {
        const ops = await project(ev, t);
        const stored: StoredEvent = { ...ev, keys: refsOf(ops) };
        const fresh = await t.insertEvents([stored]);
        if (fresh.length) {
          await t.apply(ops);
          count++;
        }
      }
      const keepFrom = head - this.window - 1;
      await t.putBlocks(chainId, [...blocks].filter(([n]) => n >= keepFrom).map(([number, hash]) => ({ number, hash })));
      // always keep the cursor block itself so the next step can check it
      if (to < keepFrom) await t.putBlocks(chainId, [{ number: to, hash: toHash.toLowerCase() }]);
      await t.pruneBlocksBelow(chainId, Math.min(keepFrom, to));
      await t.setState(chainId, { cursorBlock: to, cursorHash: toHash.toLowerCase(), headBlock: head });
    });
    this.stats.batches++;
    this.stats.events += count;
    this.stats.lastBatchAt = new Date().toISOString();
    return { head, from, to, events: count };
  }

  /** Roll back to the highest stored block that is still canonical. */
  async rollback(cursor: number, head: number): Promise<NonNullable<StepResult["reorg"]>> {
    const { chain, store, chainId, log } = this.o;
    const stored = await store.tx((t) => t.blocksFrom(chainId, 0));
    let ancestor: { number: number; hash: string } | null = null;
    for (const blk of stored) {
      if (blk.number > cursor) continue;
      const h = await chain.blockHash(blk.number);
      if (h && h.toLowerCase() === blk.hash) {
        ancestor = blk;
        break;
      }
    }
    const deep = ancestor === null;
    const target = ancestor
      ? ancestor.number
      : Math.max(this.o.startBlock - 1, (stored.length ? stored[stored.length - 1]!.number : cursor) - 1);
    const removed = await store.tx(async (t) => {
      const n = await this.rollbackTo(t, target);
      await t.setState(chainId, { cursorBlock: target, cursorHash: ancestor?.hash ?? null, headBlock: head });
      return n;
    });
    this.stats.reorgs++;
    log[deep ? "error" : "warn"]("reorg: rolled back", { from: cursor, ancestor: target, removedEvents: removed, deep });
    return { ancestor: target, removedEvents: removed, deep };
  }

  /** Delete events above `block`, delete every projection row they touched and replay the survivors. */
  async rollbackTo(t: StoreTx, block: number): Promise<number> {
    const { chainId } = this.o;
    const gone = await t.eventsAbove(chainId, block);
    const refs = [...new Set(gone.flatMap((e) => e.keys))];
    await t.deleteEventsAbove(chainId, block);
    await t.deleteBlocksAbove(chainId, block);
    if (refs.length) {
      await t.deleteRefs(refs);
      const affected = new Set(refs);
      for (const ev of await t.eventsWithRefs(chainId, refs)) {
        const ops: Op[] = (await project(ev, t)).filter((op) => affected.has(`${op.table}|${op.key}`));
        await t.apply(ops);
      }
    }
    return gone.length;
  }

  /** Forget everything for this chain and start again from startBlock. */
  async reindex(): Promise<void> {
    await this.o.store.tx(async (t) => {
      await t.wipe(this.o.chainId);
      await t.setState(this.o.chainId, { cursorBlock: this.o.startBlock - 1, cursorHash: null, headBlock: null });
    });
    this.o.log.info("reindex: state wiped", { startBlock: this.o.startBlock });
  }

  /** Loop until `signal` aborts. Sleeps when caught up; backs off on errors. */
  async run(signal: AbortSignal, idleMs = 2_000): Promise<void> {
    let backoff = 1_000;
    while (!signal.aborted) {
      try {
        const r = await this.step();
        backoff = 1_000;
        this.stats.lastError = null;
        if (r.to === undefined || r.to >= r.head) await sleep(idleMs, signal);
      } catch (e) {
        this.stats.lastError = errorMessage(e);
        this.o.log.warn("indexer step failed", { err: e });
        await sleep(backoff, signal);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
