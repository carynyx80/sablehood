// Keeper decisions. Chain reads go through `KeeperReads` and transactions through the shared TxSender, so
// every rule here is unit-tested with fakes. The keeper is permissionless: anyone can run it.
import type { Address, Hex } from "viem";
import { liquidationPrice } from "@sablehood/perps-math";
import type { Simulation, SubmitResult, TxRequest } from "@sablehood/relayer/tx";
import type { PerpsEvent } from "./perps-adapter";

/** ISableOracle.ExecutionCheck */
export const ExecutionCheck = { Ok: 0, NotYetFresh: 1, Expired: 2 } as const;
export type ExecutionCheckValue = (typeof ExecutionCheck)[keyof typeof ExecutionCheck];

export type OrderDecision = "execute" | "wait" | "expire";

/**
 * Freshness gate (spec 7.5, oracle `executionCheck`): execute only once the oracle has a round strictly
 * newer than the request; while it has none, wait; after maxExecutionDelay the order is expired and
 * executeOrder settles it as a cancellation (the contract decides, the keeper only triggers it).
 */
export function decideOrder(check: number): OrderDecision {
  if (check === ExecutionCheck.Ok) return "execute";
  if (check === ExecutionCheck.NotYetFresh) return "wait";
  if (check === ExecutionCheck.Expired) return "expire";
  throw new Error(`unknown execution check ${check}`);
}

/** Positions inside `bandBps` of their estimated liquidation price (or past it) are verified on-chain. */
export function nearLiquidation(
  p: { isLong: boolean; size: bigint; entryPrice: bigint; collateral: bigint },
  m: { inverse: boolean; feeBps: bigint; mmrBps: bigint },
  price: bigint,
  bandBps: bigint,
): boolean {
  if (p.size === 0n || price === 0n) return false;
  let lp: bigint;
  try {
    // estimate without funding/borrow (not emitted per position); the band absorbs the difference and the
    // on-chain simulation of liquidate() is the real check
    lp = liquidationPrice(m.inverse, p.isLong, p.size, p.entryPrice, p.collateral, m.feeBps, m.mmrBps);
  } catch {
    return true; // unexpected parameters: let the chain decide
  }
  return p.isLong ? price * 10_000n <= lp * (10_000n + bandBps) : price * 10_000n >= lp * (10_000n - bandBps);
}

/** Funding pokes are due once per interval per market. */
export function fundingDue(lastPokeSec: number | undefined, nowSec: number, intervalSec: number): boolean {
  return lastPokeSec === undefined || nowSec - lastPokeSec >= intervalSec;
}

export interface MarketInfo {
  id: bigint;
  inverse: boolean;
  feeBps: bigint;
  mmrBps: bigint;
}

export interface KeeperReads {
  markets(): Promise<MarketInfo[]>;
  executionCheck(marketId: bigint, requestTime: bigint): Promise<number>;
  /** oracle getPrice (view): the status the market would have if updated now */
  price(marketId: bigint): Promise<{ price: bigint; status: number; liquidationsAllowed: boolean }>;
  /** oracle state(m).lastStatus: the status last written on-chain */
  storedStatus(marketId: bigint): Promise<number>;
  simulate(req: TxRequest): Promise<Simulation>;
}

export interface KeeperSender {
  submit(req: TxRequest, opts?: { rateKey?: string }): Promise<SubmitResult>;
}

export interface KeeperTargets {
  perps: Address | null;
  oracle: Address | null;
  encodeExecuteOrder(id: bigint): Hex;
  encodeLiquidate(account: Address, marketId: bigint): Hex;
  encodePokeFunding(marketId: bigint): Hex;
  encodeUpdatePrice(marketId: bigint): Hex;
}

interface Order {
  id: bigint;
  marketId: bigint;
  requestTime: bigint;
  inflightUntil: number;
  failures: number;
  lastReason: string | null;
}
interface Position {
  account: Address;
  marketId: bigint;
  isLong: boolean;
  size: bigint;
  entryPrice: bigint;
  collateral: bigint;
}

export interface KeeperOptions {
  reads: KeeperReads;
  sender: KeeperSender;
  targets: KeeperTargets;
  fundingIntervalSec: number;
  liqBandBps: number;
  /** don't resubmit for the same order/position/market while a transaction may still be pending */
  inflightMs?: number;
  now?: () => number;
}

const posKey = (account: string, m: bigint) => `${account.toLowerCase()}:${m}`;

export class Keeper {
  readonly orders = new Map<bigint, Order>();
  readonly positions = new Map<string, Position>();
  readonly lastFunding = new Map<bigint, number>();
  private readonly inflight = new Map<string, number>();
  private readonly now: () => number;
  private readonly inflightMs: number;
  metrics = {
    executed: 0,
    lastExecutionLatencySec: null as number | null,
    liquidationsSent: 0,
    fundingPokes: 0,
    statusUpdates: 0,
    lastError: null as string | null,
  };

  constructor(private readonly o: KeeperOptions) {
    this.now = o.now ?? Date.now;
    this.inflightMs = o.inflightMs ?? 60_000;
  }

  get queueDepth(): number {
    return this.orders.size;
  }

  ingest(events: PerpsEvent[]): void {
    for (const e of events) {
      switch (e.kind) {
        case "OrderRequested":
          if (!this.orders.has(e.id)) this.orders.set(e.id, { id: e.id, marketId: e.marketId, requestTime: e.requestTime, inflightUntil: 0, failures: 0, lastReason: null });
          break;
        case "OrderExecuted": {
          const o = this.orders.get(e.id);
          if (o) {
            this.metrics.executed++;
            this.metrics.lastExecutionLatencySec = Math.max(0, Math.round(this.now() / 1000) - Number(o.requestTime));
          }
          this.orders.delete(e.id);
          break;
        }
        case "OrderCancelled":
          this.orders.delete(e.id);
          break;
        case "PositionUpdated": {
          const k = posKey(e.account, e.marketId);
          if (e.size === 0n) this.positions.delete(k);
          else this.positions.set(k, { account: e.account, marketId: e.marketId, isLong: e.isLong, size: e.size, entryPrice: e.entryPrice, collateral: e.collateral });
          this.inflight.delete(`liq:${k}`);
          break;
        }
        case "Liquidated": {
          const k = posKey(e.account, e.marketId);
          this.positions.delete(k);
          this.inflight.delete(`liq:${k}`);
          break;
        }
        case "FundingUpdated":
          this.lastFunding.set(e.marketId, Math.max(this.lastFunding.get(e.marketId) ?? 0, Number(e.timestamp)));
          break;
      }
    }
  }

  private busy(key: string): boolean {
    return (this.inflight.get(key) ?? 0) > this.now();
  }
  private async send(key: string, req: TxRequest): Promise<SubmitResult> {
    const r = await this.o.sender.submit(req);
    if (r.status === "sent") this.inflight.set(key, this.now() + this.inflightMs);
    else if (r.status !== "rate-limited") this.metrics.lastError = `${req.label}: ${r.status}${"reason" in r ? ` (${r.reason})` : ""}`;
    return r;
  }

  /** Execute (or settle expired) orders whose oracle round is fresh. */
  async executeOrders(): Promise<{ executed: bigint[]; waiting: bigint[] }> {
    const res = { executed: [] as bigint[], waiting: [] as bigint[] };
    const perps = this.o.targets.perps;
    if (!perps) return res;
    for (const o of [...this.orders.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (o.inflightUntil > this.now()) continue;
      const decision = decideOrder(await this.o.reads.executionCheck(o.marketId, o.requestTime));
      if (decision === "wait") {
        res.waiting.push(o.id);
        continue;
      }
      const r = await this.o.sender.submit({ to: perps, data: this.o.targets.encodeExecuteOrder(o.id), label: decision === "execute" ? "executeOrder" : "executeOrder(expired)" });
      if (r.status === "sent") {
        o.inflightUntil = this.now() + this.inflightMs;
        res.executed.push(o.id);
      } else if (r.status === "rate-limited") {
        break;
      } else {
        o.failures++;
        o.lastReason = r.status === "simulation-failed" ? r.reason : r.status;
        // back off exponentially on a failing order (another keeper may have executed it)
        o.inflightUntil = this.now() + Math.min(2 ** o.failures * 1000, 300_000);
        this.metrics.lastError = `executeOrder ${o.id}: ${o.lastReason}`;
      }
    }
    return res;
  }

  /** One pass of the liquidation scanner (call once per new block). */
  async scanLiquidations(): Promise<{ candidates: number; sent: number }> {
    const perps = this.o.targets.perps;
    if (!perps || this.positions.size === 0) return { candidates: 0, sent: 0 };
    const markets = new Map((await this.o.reads.markets()).map((m) => [m.id, m]));
    const prices = new Map<bigint, Awaited<ReturnType<KeeperReads["price"]>>>();
    let candidates = 0;
    let sent = 0;
    for (const [k, p] of this.positions) {
      const m = markets.get(p.marketId);
      if (!m || this.busy(`liq:${k}`)) continue;
      if (!prices.has(p.marketId)) prices.set(p.marketId, await this.o.reads.price(p.marketId));
      const px = prices.get(p.marketId)!;
      if (!px.liquidationsAllowed || !nearLiquidation(p, m, px.price, BigInt(this.o.liqBandBps))) continue;
      candidates++;
      const req = { to: perps, data: this.o.targets.encodeLiquidate(p.account, p.marketId), label: "liquidate" };
      const sim = await this.o.reads.simulate(req); // on-chain verification: only liquidatable positions pass
      if (!sim.ok) continue;
      const r = await this.send(`liq:${k}`, req);
      if (r.status === "sent") {
        sent++;
        this.metrics.liquidationsSent++;
      } else if (r.status === "rate-limited") break;
    }
    return { candidates, sent };
  }

  /** Hourly (configurable) pokeFunding per market. */
  async pokeFunding(): Promise<bigint[]> {
    const perps = this.o.targets.perps;
    if (!perps) return [];
    const nowSec = Math.floor(this.now() / 1000);
    const poked: bigint[] = [];
    for (const m of await this.o.reads.markets()) {
      if (this.busy(`fund:${m.id}`) || !fundingDue(this.lastFunding.get(m.id), nowSec, this.o.fundingIntervalSec)) continue;
      const r = await this.send(`fund:${m.id}`, { to: perps, data: this.o.targets.encodePokeFunding(m.id), label: "pokeFunding" });
      if (r.status === "sent") {
        this.lastFunding.set(m.id, nowSec);
        this.metrics.fundingPokes++;
        poked.push(m.id);
      }
    }
    return poked;
  }

  /** Market-hours and breaker transitions: write the oracle status when the view differs from storage. */
  async marketHours(): Promise<bigint[]> {
    const oracle = this.o.targets.oracle;
    if (!oracle) return [];
    const updated: bigint[] = [];
    for (const m of await this.o.reads.markets()) {
      if (this.busy(`status:${m.id}`)) continue;
      const [view, stored] = await Promise.all([this.o.reads.price(m.id), this.o.reads.storedStatus(m.id)]);
      if (view.status === stored) continue;
      const r = await this.send(`status:${m.id}`, { to: oracle, data: this.o.targets.encodeUpdatePrice(m.id), label: "updatePrice" });
      if (r.status === "sent") {
        this.metrics.statusUpdates++;
        updated.push(m.id);
      }
    }
    return updated;
  }

  status() {
    const nowSec = Math.floor(this.now() / 1000);
    const oldest = [...this.orders.values()].reduce<bigint | null>((a, o) => (a === null || o.requestTime < a ? o.requestTime : a), null);
    return {
      queueDepth: this.orders.size,
      oldestOrderAgeSec: oldest === null ? null : nowSec - Number(oldest),
      trackedPositions: this.positions.size,
      ...this.metrics,
    };
  }
}
