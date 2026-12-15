import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, getAddress, toFunctionSelector, type AbiEvent, type Address, type Hex } from "viem";
import { SablePerpsAbi } from "@sablehood/abi";
import { TxSender, type Simulation, type SubmitResult, type TxRequest } from "@sablehood/relayer/tx";
import { createLogger } from "@sablehood/indexer/kit";
import { decideOrder, ExecutionCheck, fundingDue, Keeper, MarketStatus, nearLiquidation, type KeeperReads, type MarketInfo } from "../src/keeper";
import { decodePerpsLogs, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, ORDER_REQUESTED_TOPIC, type PerpsEvent } from "../src/perps-adapter";
import { encodeUpdatePrice } from "../src/chain";

const PERPS = "0x00000000000000000000000000000000000000a1" as Address;
const ORACLE = "0x00000000000000000000000000000000000000a2" as Address;
const ALICE = "0x00000000000000000000000000000000000000b1" as Address;
const E18 = 10n ** 18n;

class FakeReads implements KeeperReads {
  checks = new Map<bigint, number>(); // marketId -> execution check
  prices = new Map<bigint, { price: bigint; status: number; liquidationsAllowed: boolean }>();
  stored = new Map<bigint, number>();
  liquidatable = new Set<string>();
  onchain = new Map<string, { isLong: boolean; size: bigint; entryPrice: bigint; collateral: bigint }>();
  accrued = new Map<bigint, number>();
  calls: string[] = [];
  constructor(public mkts: MarketInfo[]) {}
  async markets() { return this.mkts; }
  async executionCheck(m: bigint, t: bigint) { this.calls.push(`check:${m}:${t}`); return this.checks.get(m) ?? ExecutionCheck.NotYetFresh; }
  async price(m: bigint) { return this.prices.get(m) ?? { price: 0n, status: 0, liquidationsAllowed: true }; }
  async storedStatus(m: bigint) { return this.stored.get(m) ?? 0; }
  async position(a: Address, m: bigint) { this.calls.push(`position:${a}:${m}`); return this.onchain.get(`${a}:${m}`) ?? { isLong: false, size: 0n, entryPrice: 0n, collateral: 0n }; }
  async lastAccrual(m: bigint) { return this.accrued.get(m) ?? 0; }
  async simulate(req: TxRequest): Promise<Simulation> { return this.liquidatable.has(req.data) ? { ok: true, gas: 1n } : { ok: false, reason: "NotLiquidatable" }; }
}
class FakeSender {
  sent: TxRequest[] = [];
  next: SubmitResult["status"] = "sent";
  async submit(req: TxRequest): Promise<SubmitResult> {
    if (this.next === "rate-limited") return { status: "rate-limited", retryInMs: 1000 };
    if (this.next === "simulation-failed") return { status: "simulation-failed", reason: "OrderNotPending" };
    this.sent.push(req);
    return { status: "sent", hash: `0x${"11".repeat(32)}`, nonce: this.sent.length };
  }
}

const linear: MarketInfo = { id: 1n, inverse: false, feeBps: 10n, mmrBps: 50n };
function setup(now = { t: 1_700_000_000_000 }) {
  const reads = new FakeReads([linear]);
  const sender = new FakeSender();
  const keeper = new Keeper({
    reads,
    sender,
    targets: { perps: PERPS, oracle: ORACLE, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, encodeUpdatePrice },
    fundingIntervalSec: 3600,
    liqBandBps: 300,
    now: () => now.t,
  });
  return { reads, sender, keeper, now };
}

describe("freshness gating", () => {
  it("maps oracle execution checks to decisions", () => {
    expect(decideOrder(ExecutionCheck.Ok)).toBe("execute");
    expect(decideOrder(ExecutionCheck.NotYetFresh)).toBe("wait");
    expect(decideOrder(ExecutionCheck.Expired)).toBe("expire");
    expect(() => decideOrder(7)).toThrow();
  });

  it("waits for a fresh round, then executes once", async () => {
    const { reads, sender, keeper, now } = setup();
    keeper.ingest([{ kind: "OrderRequested", id: 7n, marketId: 1n, requestTime: 1_699_999_990n }]);
    expect(await keeper.executeOrders()).toEqual({ executed: [], waiting: [7n] });
    expect(sender.sent).toHaveLength(0);
    expect(reads.calls).toEqual(["check:1:1699999990"]);

    reads.checks.set(1n, ExecutionCheck.Ok);
    expect((await keeper.executeOrders()).executed).toEqual([7n]);
    expect(sender.sent[0]).toMatchObject({ to: PERPS, data: encodeExecuteOrder(7n), label: "executeOrder" });
    // in flight: not resubmitted on the next tick
    await keeper.executeOrders();
    expect(sender.sent).toHaveLength(1);
    // executed event clears the queue and records latency
    now.t += 4000;
    keeper.ingest([{ kind: "OrderExecuted", id: 7n }]);
    expect(keeper.queueDepth).toBe(0);
    expect(keeper.metrics.lastExecutionLatencySec).toBe(14);
  });

  it("triggers settlement of expired orders", async () => {
    const { reads, sender, keeper } = setup();
    reads.checks.set(1n, ExecutionCheck.Expired);
    keeper.ingest([{ kind: "OrderRequested", id: 3n, marketId: 1n, requestTime: 1n }]);
    await keeper.executeOrders();
    expect(sender.sent[0]!.label).toBe("executeOrder(expired)");
  });

  it("backs off on a failing order and stops on rate limit", async () => {
    const { reads, sender, keeper, now } = setup();
    reads.checks.set(1n, ExecutionCheck.Ok);
    keeper.ingest([{ kind: "OrderRequested", id: 1n, marketId: 1n, requestTime: 1n }, { kind: "OrderRequested", id: 2n, marketId: 1n, requestTime: 1n }]);
    sender.next = "simulation-failed";
    await keeper.executeOrders();
    expect(keeper.metrics.lastError).toMatch(/OrderNotPending/);
    sender.next = "sent";
    await keeper.executeOrders();
    expect(sender.sent).toHaveLength(0); // both backing off
    now.t += 2_001;
    sender.next = "rate-limited";
    expect((await keeper.executeOrders()).executed).toEqual([]);
    sender.next = "sent";
    expect((await keeper.executeOrders()).executed).toEqual([1n, 2n]);
  });
});

describe("liquidation scanner", () => {
  // linear long: 10 tokens at 1000 sats/token (price = sats*1e18 per token), 2000 sats collateral (5x)
  const pos = { isLong: true, size: 10n * E18, entryPrice: 1000n * E18, collateral: 2000n };

  it("prefilters with the liquidation price band", () => {
    expect(nearLiquidation(pos, linear, 1000n * E18, 300n)).toBe(false);
    expect(nearLiquidation(pos, linear, 600n * E18, 300n)).toBe(true);
    expect(nearLiquidation({ ...pos, size: 0n }, linear, 1n, 300n)).toBe(false);
    expect(nearLiquidation({ ...pos, isLong: false }, linear, 1000n * E18, 300n)).toBe(false);
    expect(nearLiquidation({ ...pos, isLong: false }, linear, 1400n * E18, 300n)).toBe(true);
  });

  it("liquidates only positions the chain confirms", async () => {
    const { reads, sender, keeper } = setup();
    const BOB = "0x00000000000000000000000000000000000000b2" as Address;
    keeper.ingest([
      { kind: "PositionSet", account: ALICE, marketId: 1n, ...pos },
      { kind: "PositionSet", account: BOB, marketId: 1n, ...pos, collateral: 9000n },
    ]);
    reads.prices.set(1n, { price: 600n * E18, status: 0, liquidationsAllowed: true });
    expect(await keeper.scanLiquidations()).toEqual({ candidates: 1, sent: 0 }); // simulation says no
    reads.liquidatable.add(encodeLiquidate(ALICE, 1n));
    expect(await keeper.scanLiquidations()).toEqual({ candidates: 1, sent: 1 });
    expect(sender.sent[0]).toMatchObject({ to: PERPS, data: encodeLiquidate(ALICE, 1n) });
    expect(await keeper.scanLiquidations()).toEqual({ candidates: 0, sent: 0 }); // in flight
    keeper.ingest([{ kind: "PositionGone", account: ALICE, marketId: 1n, liquidated: true }]);
    expect(keeper.positions.size).toBe(1);
  });

  it("tracks increases (keeping the side), partial closes and closes", () => {
    const { keeper } = setup();
    keeper.ingest([
      { kind: "PositionSet", account: ALICE, marketId: 1n, ...pos, isLong: false },
      { kind: "PositionSet", account: ALICE, marketId: 1n, isLong: null, size: 15n * E18, entryPrice: 1100n * E18, collateral: 3000n },
    ]);
    expect([...keeper.positions.values()]).toMatchObject([{ isLong: false, size: 15n * E18, entryPrice: 1100n * E18, collateral: 3000n, stale: false }]);
    keeper.ingest([{ kind: "PositionReduced", account: ALICE, marketId: 1n, size: 5n * E18, collateral: 900n }]);
    expect([...keeper.positions.values()]).toMatchObject([{ isLong: false, size: 5n * E18, entryPrice: 1100n * E18, collateral: 900n }]);
    keeper.ingest([{ kind: "PositionGone", account: ALICE, marketId: 1n, liquidated: false }]);
    expect(keeper.positions.size).toBe(0);
  });

  it("re-reads positions first seen through an increase or decrease (keeper started after the open)", async () => {
    const { reads, sender, keeper } = setup();
    const BOB = "0x00000000000000000000000000000000000000b2" as Address;
    keeper.ingest([
      { kind: "PositionSet", account: ALICE, marketId: 1n, isLong: null, ...{ size: pos.size, entryPrice: pos.entryPrice, collateral: pos.collateral } },
      { kind: "PositionReduced", account: BOB, marketId: 1n, size: 1n, collateral: 1n },
    ]);
    expect([...keeper.positions.values()].every((p) => p.stale)).toBe(true);
    reads.onchain.set(`${ALICE}:1`, { ...pos, isLong: false }); // a short: far from liquidation when the price falls
    reads.prices.set(1n, { price: 600n * E18, status: 0, liquidationsAllowed: true });
    reads.liquidatable.add(encodeLiquidate(ALICE, 1n));
    expect(await keeper.scanLiquidations()).toEqual({ candidates: 0, sent: 0 });
    expect(reads.calls).toEqual([`position:${ALICE}:1`, `position:${BOB}:1`]);
    expect([...keeper.positions.values()]).toMatchObject([{ account: ALICE, isLong: false, stale: false }]); // BOB had none on-chain
    expect(sender.sent).toHaveLength(0);
  });

  it("does nothing while liquidations are not allowed", async () => {
    const { reads, sender, keeper } = setup();
    keeper.ingest([{ kind: "PositionSet", account: ALICE, marketId: 1n, ...pos }]);
    reads.prices.set(1n, { price: 1n * E18, status: 2, liquidationsAllowed: false });
    reads.liquidatable.add(encodeLiquidate(ALICE, 1n));
    expect(await keeper.scanLiquidations()).toEqual({ candidates: 0, sent: 0 });
    expect(sender.sent).toHaveLength(0);
  });
});

describe("funding pokes and market hours", () => {
  it("pokes a market once it has not accrued for an interval", async () => {
    const { reads, sender, keeper, now } = setup();
    expect(fundingDue(undefined, 10, 3600)).toBe(true);
    expect(fundingDue(10, 3609, 3600)).toBe(false);
    reads.accrued.set(1n, now.t / 1000 - 3000); // markets(1).lastAccrual: a trade 50 minutes ago
    expect(await keeper.pokeFunding()).toEqual([]);
    now.t += 600_000;
    expect(await keeper.pokeFunding()).toEqual([1n]);
    expect(sender.sent[0]).toMatchObject({ data: encodePokeFunding(1n), label: "pokeFunding" });
    now.t += 61_000;
    expect(await keeper.pokeFunding()).toEqual([]);
  });

  it("skips markets the oracle would report Frozen (pokeFunding reverts MarketFrozen)", async () => {
    const { reads, sender, keeper } = setup();
    reads.prices.set(1n, { price: 1n, status: MarketStatus.Frozen, liquidationsAllowed: false });
    expect(await keeper.pokeFunding()).toEqual([]);
    reads.prices.set(1n, { price: 1n, status: MarketStatus.CloseOnly, liquidationsAllowed: true });
    expect(await keeper.pokeFunding()).toEqual([1n]);
    expect(sender.sent).toHaveLength(1);
  });

  it("writes the oracle status when the view differs from storage", async () => {
    const { reads, sender, keeper } = setup();
    reads.prices.set(1n, { price: 1n, status: 1, liquidationsAllowed: true });
    reads.stored.set(1n, 1);
    expect(await keeper.marketHours()).toEqual([]);
    reads.stored.set(1n, 0); // session closed: view says CloseOnly, storage still Open
    expect(await keeper.marketHours()).toEqual([1n]);
    expect(sender.sent[0]).toMatchObject({ to: ORACLE, data: encodeUpdatePrice(1n), label: "updatePrice" });
  });

  it("idles without deployed contracts", async () => {
    const reads = new FakeReads([linear]);
    const sender = new FakeSender();
    const k = new Keeper({ reads, sender, targets: { perps: null, oracle: null, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, encodeUpdatePrice }, fundingIntervalSec: 3600, liqBandBps: 300 });
    k.ingest([{ kind: "OrderRequested", id: 1n, marketId: 1n, requestTime: 1n }]);
    expect(await k.executeOrders()).toEqual({ executed: [], waiting: [] });
    expect(await k.pokeFunding()).toEqual([]);
    expect(await k.marketHours()).toEqual([]);
    expect(reads.calls).toEqual([]);
  });
});

describe("perps adapter", () => {
  const log = (eventName: string, args: Record<string, unknown>, blockNumber = 10n) => {
    const item = getAbiItem({ abi: SablePerpsAbi, name: eventName as never }) as AbiEvent;
    const topics = encodeEventTopics({ abi: [item], eventName: item.name, args: args as never }) as [Hex, ...Hex[]];
    const data = encodeAbiParameters(item.inputs.filter((i) => !i.indexed), item.inputs.filter((i) => !i.indexed).map((i) => args[i.name!]) as never);
    return { topics, data, blockNumber };
  };

  it("decodes the final SablePerps events; requestTime is the request block's timestamp", () => {
    const BOB = "0x00000000000000000000000000000000000000b2" as Address;
    const req = log("OrderRequested", { id: 9n, account: ALICE, market: 1n, kind: 0, isLong: true, sizeDelta: 1n, collateralDelta: 2n, acceptablePrice: 3n, executionFee: 4n }, 77n);
    expect(req.topics[0]).toBe(ORDER_REQUESTED_TOPIC);
    const logs = [
      req,
      log("OrderExecuted", { id: 9n, keeper: BOB, price: 5n }),
      log("OrderCancelled", { id: 8n, by: BOB, reason: 2 }),
      log("PositionOpened", { account: ALICE, market: 1n, isLong: true, size: 10n, entry: 20n, collateral: 30n, reserve: 40n, fee: 1n }),
      log("PositionIncreased", { account: ALICE, market: 1n, sizeDelta: 5n, price: 21n, size: 15n, entry: 22n, collateral: 35n, reserve: 50n, fee: 1n }),
      log("PositionDecreased", { account: ALICE, market: 1n, sizeDelta: 5n, price: 21n, pnl: -3n, fee: 1n, payout: 2n, size: 10n, collateral: 25n, reserve: 30n }),
      log("PositionClosed", { account: ALICE, market: 1n, price: 21n, pnl: 4n, fee: 1n, payout: 20n }),
      log("Liquidated", { account: BOB, market: 2n, liquidator: ALICE, price: 1n, size: 1n, pnl: -1n, liquidatorReward: 1n, toPool: 1n, badDebt: 0n }),
      log("FundingUpdated", { market: 1n, rate: 1n, fundingIndex: 2n, borrowIndex: 3n }),
      { topics: [`0x${"00".repeat(32)}`] as [Hex], data: "0x" as Hex, blockNumber: 1n },
    ];
    const seen: bigint[] = [];
    const out = decodePerpsLogs(logs, (b) => (seen.push(b), 1_700_000_123n));
    expect(seen).toEqual([77n]);
    expect(out).toEqual<PerpsEvent[]>([
      { kind: "OrderRequested", id: 9n, marketId: 1n, requestTime: 1_700_000_123n },
      { kind: "OrderExecuted", id: 9n },
      { kind: "OrderCancelled", id: 8n },
      { kind: "PositionSet", account: getAddress(ALICE), marketId: 1n, isLong: true, size: 10n, entryPrice: 20n, collateral: 30n },
      { kind: "PositionSet", account: getAddress(ALICE), marketId: 1n, isLong: null, size: 15n, entryPrice: 22n, collateral: 35n },
      { kind: "PositionReduced", account: getAddress(ALICE), marketId: 1n, size: 10n, collateral: 25n },
      { kind: "PositionGone", account: getAddress(ALICE), marketId: 1n, liquidated: false },
      { kind: "PositionGone", account: getAddress(BOB), marketId: 2n, liquidated: true },
    ]);
  });

  it("encodes the three keeper calls against the generated ABI", () => {
    expect(encodeExecuteOrder(1n).slice(0, 10)).toBe(toFunctionSelector("executeOrder(uint256)"));
    expect(encodeLiquidate(ALICE, 1n).slice(0, 10)).toBe(toFunctionSelector("liquidate(address,uint256)"));
    expect(encodePokeFunding(1n).slice(0, 10)).toBe(toFunctionSelector("pokeFunding(uint256)"));
  });

  it("works through the real TxSender (simulate -> send) path", async () => {
    const chain = {
      address: "0x00000000000000000000000000000000000000ee" as Address,
      sent: [] as unknown[],
      async pendingNonce() { return 0; },
      async balance() { return 10n ** 18n; },
      async fees() { return { maxFeePerGas: 1_000_000_000n, maxPriorityFeePerGas: 1n }; },
      async simulate() { return { ok: true as const, gas: 50_000n }; },
      async send(r: unknown) { this.sent.push(r); return `0x${"22".repeat(32)}` as Hex; },
      async receipt() { return null; },
    };
    const sender = new TxSender({ chain, maxFeeGwei: 2, minBalanceWei: 0n, ratePerMinute: 60, log: createLogger("test", { level: "error" }) });
    const reads = new FakeReads([linear]);
    reads.checks.set(1n, ExecutionCheck.Ok);
    const k = new Keeper({ reads, sender, targets: { perps: PERPS, oracle: ORACLE, encodeExecuteOrder, encodeLiquidate, encodePokeFunding, encodeUpdatePrice }, fundingIntervalSec: 3600, liqBandBps: 300 });
    k.ingest([{ kind: "OrderRequested", id: 5n, marketId: 1n, requestTime: 1n }]);
    await k.executeOrders();
    expect(chain.sent).toHaveLength(1);
    expect(chain.sent[0]).toMatchObject({ to: PERPS, data: encodeExecuteOrder(5n), nonce: 0, gas: 60_000n });
  });
});
