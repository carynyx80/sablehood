// Chain snapshots for the trade, pool and portfolio screens. Every function reads at one block number so
// the dual-read helper can compare both RPCs field by field (src/lib/dualRead.ts).
import {
  SableOracleAbi,
  SablePerpsAbi,
  SablePerpsViewsAbi,
  SablePoolAbi,
  SableRiskConfigAbi,
} from "@sablehood/abi";
import { erc20Abi, hexToString, type PublicClient } from "viem";
import type { Address, PerpsAddresses, PoolAddresses } from "./addresses";

type Client = Pick<PublicClient, "readContract" | "getLogs" | "getBlock">;

export interface MarketParams {
  feeBps: bigint;
  maxLeverageX: bigint;
  mmrBps: bigint;
  maxDeviationBps: bigint;
  maxMoveBps: bigint;
  maxCloseStalenessSec: bigint;
  heartbeatSec: bigint;
  btcHeartbeatSec: bigint;
  graceSec: bigint;
  gapBandBps: bigint;
  skewScale: bigint;
  oiCapLong: bigint;
  oiCapShort: bigint;
  minSize: bigint;
  perBlockNotionalCapSats: bigint;
}

export interface PriceData {
  price: bigint;
  updatedAt: bigint;
  roundId: bigint;
  status: number;
  reasons: bigint;
  singleSource: boolean;
  liquidationsAllowed: boolean;
}

export interface MarketSnapshot {
  id: number;
  name: string;
  inverse: boolean;
  params: MarketParams;
  primaryFeed: Address;
  secondaryFeed: Address;
  calendarId: bigint;
  price: PriceData;
  longOI: bigint;
  shortOI: bigint;
  skew: bigint;
  /** Projected funding rate per second, 1e18 = 100 % of notional (positive: longs pay). */
  fundingRate: bigint;
}

export interface TradeGlobals {
  /** Collateral token, read from SablePerps.sats() (cbBTC on mainnet). Amounts are its base units: 1 = 1 sat. */
  sats: Address;
  /** The collateral token's own symbol(), as the chain reports it. */
  satsSymbol: string;
  minExecutionFee: bigint;
  skewFeeCapBps: bigint;
  maxProfitMultiple: bigint;
  liqFeeBps: bigint;
  maxExecutionDelaySec: bigint;
  maxUtilisationBps: bigint;
  poolAssets: bigint;
  poolReserved: bigint;
}

export interface TradeSnapshot {
  blockTimestamp: bigint;
  globals: TradeGlobals;
  markets: MarketSnapshot[];
}

const at = (blockNumber: bigint) => ({ blockNumber });

export function decodeName(b: `0x${string}`): string {
  return hexToString(b, { size: 32 }).replace(/\0+$/, "");
}

export async function readTrade(c: Client, a: PerpsAddresses, blockNumber: bigint): Promise<TradeSnapshot> {
  const rc = { address: a.riskConfig, abi: SableRiskConfigAbi } as const;
  const [block, count, sats, minExecutionFee, skewFeeCapBps, maxProfitMultiple, liqFeeBps, maxExecutionDelaySec, maxUtilisationBps, poolAssets, poolReserved] =
    await Promise.all([
      c.getBlock({ blockNumber }),
      c.readContract({ ...rc, functionName: "marketCount", ...at(blockNumber) }),
      c.readContract({ address: a.perps, abi: SablePerpsAbi, functionName: "sats", ...at(blockNumber) }),
      c.readContract({ address: a.perps, abi: SablePerpsAbi, functionName: "minExecutionFee", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "skewFeeCapBps", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "maxProfitMultiple", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "liqFeeBps", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "maxExecutionDelaySec", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "maxUtilisationBps", ...at(blockNumber) }),
      c.readContract({ address: a.pool, abi: SablePoolAbi, functionName: "totalAssets", ...at(blockNumber) }),
      c.readContract({ address: a.pool, abi: SablePoolAbi, functionName: "reserved", ...at(blockNumber) }),
    ]);
  const ids = Array.from({ length: Number(count) }, (_, i) => i);
  const [markets, satsSymbol] = await Promise.all([
    Promise.all(ids.map((id) => readMarket(c, a, id, blockNumber))),
    c.readContract({ address: sats as Address, abi: erc20Abi, functionName: "symbol", ...at(blockNumber) }),
  ]);
  return {
    blockTimestamp: block.timestamp,
    globals: {
      sats: sats as Address,
      satsSymbol,
      minExecutionFee,
      skewFeeCapBps,
      maxProfitMultiple,
      liqFeeBps,
      maxExecutionDelaySec,
      maxUtilisationBps,
      poolAssets,
      poolReserved,
    },
    markets,
  };
}

async function readMarket(c: Client, a: PerpsAddresses, id: number, blockNumber: bigint): Promise<MarketSnapshot> {
  const m = BigInt(id);
  const rc = { address: a.riskConfig, abi: SableRiskConfigAbi } as const;
  const [name, params, oc, inverse, price, oi, mv] = await Promise.all([
    c.readContract({ ...rc, functionName: "marketName", args: [m], ...at(blockNumber) }),
    c.readContract({ ...rc, functionName: "marketParams", args: [m], ...at(blockNumber) }),
    c.readContract({ ...rc, functionName: "oracleConfig", args: [m], ...at(blockNumber) }),
    c.readContract({ ...rc, functionName: "isInverse", args: [m], ...at(blockNumber) }),
    c.readContract({ address: a.oracle, abi: SableOracleAbi, functionName: "getPrice", args: [m], ...at(blockNumber) }),
    c.readContract({ address: a.views, abi: SablePerpsViewsAbi, functionName: "openInterest", args: [m], ...at(blockNumber) }),
    c.readContract({ address: a.views, abi: SablePerpsViewsAbi, functionName: "marketView", args: [m], ...at(blockNumber) }),
  ]);
  return {
    id,
    name: decodeName(name),
    inverse,
    params: { ...params },
    primaryFeed: oc.primaryFeed,
    secondaryFeed: oc.secondaryFeed,
    calendarId: oc.calendarId,
    price: { ...price, roundId: BigInt(price.roundId) },
    longOI: oi[0],
    shortOI: oi[1],
    skew: oi[2],
    fundingRate: mv[1],
  };
}

// ------------------------------------------------------------------ account

export interface PositionSnapshot {
  market: number;
  isLong: boolean;
  size: bigint;
  entry: bigint;
  collateral: bigint;
  reserve: bigint;
  /** From SablePerpsViews.positionHealth; null when the view reverts (for example no oracle price). */
  health: {
    pnl: bigint;
    notional: bigint;
    closeFee: bigint;
    equity: bigint;
    maintenance: bigint;
    liquidatable: boolean;
    fundingDue: bigint;
    borrowDue: bigint;
    liquidationPrice: bigint;
    price: bigint;
  } | null;
}

export type OrderOutcome =
  | { state: "pending" }
  | { state: "executed"; price: bigint; blockNumber: bigint; tx: `0x${string}` }
  | { state: "cancelled"; reason: number; by: Address; blockNumber: bigint; tx: `0x${string}` };

export interface OrderSnapshot {
  id: bigint;
  market: number;
  kind: number; // 0 MarketIncrease, 1 MarketDecrease
  isLong: boolean;
  sizeDelta: bigint;
  collateralDelta: bigint;
  acceptablePrice: bigint;
  executionFee: bigint;
  requestTime: bigint;
  requestBlock: bigint;
  requestTx: `0x${string}`;
  outcome: OrderOutcome;
}

export interface AccountSnapshot {
  satsBalance: bigint;
  satsAllowance: bigint;
  freeCollateral: bigint;
  root: `0x${string}`;
  closed: boolean;
  usedCount: bigint;
  pendingOrderCount: bigint;
  positions: PositionSnapshot[];
  orders: OrderSnapshot[];
}

const ZERO_ROOT = `0x${"00".repeat(32)}` as const;
/** Orders shown per account (most recent first). */
export const ORDER_HISTORY = 12;

export async function readAccount(
  c: Client,
  a: PerpsAddresses,
  sats: Address,
  marketCount: number,
  account: Address,
  blockNumber: bigint,
): Promise<AccountSnapshot> {
  const p = { address: a.perps, abi: SablePerpsAbi } as const;
  const [satsBalance, satsAllowance, freeCollateral, root, closed, pendingOrderCount] = await Promise.all([
    c.readContract({ address: sats, abi: erc20Abi, functionName: "balanceOf", args: [account], ...at(blockNumber) }),
    c.readContract({ address: sats, abi: erc20Abi, functionName: "allowance", args: [account, a.perps], ...at(blockNumber) }),
    c.readContract({ ...p, functionName: "freeCollateral", args: [account], ...at(blockNumber) }),
    c.readContract({ ...p, functionName: "rootOf", args: [account], ...at(blockNumber) }),
    c.readContract({ ...p, functionName: "closed", args: [account], ...at(blockNumber) }),
    c.readContract({ ...p, functionName: "pendingOrderCount", args: [account], ...at(blockNumber) }),
  ]);
  const usedCount =
    root === ZERO_ROOT ? 0n : await c.readContract({ ...p, functionName: "usedCount", args: [root], ...at(blockNumber) });

  const positions = (
    await Promise.all(
      Array.from({ length: marketCount }, (_, id) => readPosition(c, a, account, id, blockNumber)),
    )
  ).filter((x): x is PositionSnapshot => x !== null);

  const orders = await readOrders(c, a, account, blockNumber);
  return { satsBalance, satsAllowance, freeCollateral, root, closed, usedCount, pendingOrderCount, positions, orders };
}

async function readPosition(c: Client, a: PerpsAddresses, account: Address, id: number, blockNumber: bigint): Promise<PositionSnapshot | null> {
  const m = BigInt(id);
  const pos = await c.readContract({ address: a.views, abi: SablePerpsViewsAbi, functionName: "getPosition", args: [account, m], ...at(blockNumber) });
  if (pos.size === 0n) return null;
  let health: PositionSnapshot["health"] = null;
  try {
    const [h, fundingDue, borrowDue, liquidationPrice, price] = await c.readContract({
      address: a.views,
      abi: SablePerpsViewsAbi,
      functionName: "positionHealth",
      args: [account, m],
      ...at(blockNumber),
    });
    health = { ...h, fundingDue, borrowDue, liquidationPrice, price };
  } catch {
    health = null;
  }
  return { market: id, isLong: pos.isLong, size: pos.size, entry: pos.entry, collateral: pos.collateral, reserve: pos.reserve, health };
}

const orderRequested = SablePerpsAbi.find((x) => x.type === "event" && x.name === "OrderRequested")!;
const orderExecuted = SablePerpsAbi.find((x) => x.type === "event" && x.name === "OrderExecuted")!;
const orderCancelled = SablePerpsAbi.find((x) => x.type === "event" && x.name === "OrderCancelled")!;

async function readOrders(c: Client, a: PerpsAddresses, account: Address, blockNumber: bigint): Promise<OrderSnapshot[]> {
  const range = { address: a.perps, fromBlock: a.fromBlock, toBlock: blockNumber } as const;
  const requested = (await c.getLogs({ ...range, event: orderRequested, args: { account } } as never)) as unknown as {
    args: { id: bigint; market: bigint; kind: number; isLong: boolean; sizeDelta: bigint; collateralDelta: bigint; acceptablePrice: bigint; executionFee: bigint };
    blockNumber: bigint;
    transactionHash: `0x${string}`;
  }[];
  const recent = requested.slice(-ORDER_HISTORY).reverse();
  if (recent.length === 0) return [];
  const ids = recent.map((r) => r.args.id);
  const [executed, cancelled, live] = await Promise.all([
    c.getLogs({ ...range, event: orderExecuted, args: { id: ids } } as never) as unknown as Promise<
      { args: { id: bigint; price: bigint }; blockNumber: bigint; transactionHash: `0x${string}` }[]
    >,
    c.getLogs({ ...range, event: orderCancelled, args: { id: ids } } as never) as unknown as Promise<
      { args: { id: bigint; by: Address; reason: number }; blockNumber: bigint; transactionHash: `0x${string}` }[]
    >,
    Promise.all(
      ids.map((id) => c.readContract({ address: a.views, abi: SablePerpsViewsAbi, functionName: "getOrder", args: [id], ...at(blockNumber) })),
    ),
  ]);
  return recent.map((r, i) => {
    const id = r.args.id;
    const ex = executed.find((e) => e.args.id === id);
    const ca = cancelled.find((e) => e.args.id === id);
    const outcome: OrderOutcome = ex
      ? { state: "executed", price: ex.args.price, blockNumber: ex.blockNumber, tx: ex.transactionHash }
      : ca
        ? { state: "cancelled", reason: Number(ca.args.reason), by: ca.args.by, blockNumber: ca.blockNumber, tx: ca.transactionHash }
        : { state: "pending" };
    return {
      id,
      market: Number(r.args.market),
      kind: Number(r.args.kind),
      isLong: r.args.isLong,
      sizeDelta: r.args.sizeDelta,
      collateralDelta: r.args.collateralDelta,
      acceptablePrice: r.args.acceptablePrice,
      executionFee: r.args.executionFee,
      requestTime: live[i]!.requestTime,
      requestBlock: r.blockNumber,
      requestTx: r.transactionHash,
      outcome,
    };
  });
}

// ------------------------------------------------------------------ pool

export interface PoolSnapshot {
  blockTimestamp: bigint;
  /** The pool's asset(): the collateral token (cbBTC on mainnet). */
  sats: Address;
  satsSymbol: string;
  totalAssets: bigint;
  insuranceAssets: bigint;
  reserved: bigint;
  freeAssets: bigint;
  nav: bigint;
  unrealisedTraderPnl: bigint;
  totalSupply: bigint;
  decimals: number;
  maxUtilisationBps: bigint;
  lpCooldownSec: bigint;
  /** Realised flows over [fromBlock, blockNumber], from pool events. */
  history: {
    fromBlock: bigint;
    toBlock: bigint;
    inflows: { kind: number; toLp: bigint; toInsurance: bigint }[];
    profitPaid: bigint;
    badDebt: { requested: bigint; fromInsurance: bigint; fromLp: bigint; uncovered: bigint };
  };
}

export interface PoolAccountSnapshot {
  satsBalance: bigint;
  satsAllowance: bigint;
  shares: bigint;
  requests: { id: bigint; shares: bigint; unlockTime: bigint }[];
}

const inflowEvent = SablePoolAbi.find((x) => x.type === "event" && x.name === "Inflow")!;
const profitEvent = SablePoolAbi.find((x) => x.type === "event" && x.name === "ProfitPaid")!;
const badDebtEvent = SablePoolAbi.find((x) => x.type === "event" && x.name === "BadDebtCovered")!;
const wrEvent = SablePoolAbi.find((x) => x.type === "event" && x.name === "WithdrawalRequested")!;

export async function readPool(c: Client, a: PoolAddresses, blockNumber: bigint): Promise<PoolSnapshot> {
  const pl = { address: a.pool, abi: SablePoolAbi } as const;
  const rc = { address: a.riskConfig, abi: SableRiskConfigAbi } as const;
  const range = { address: a.pool, fromBlock: a.fromBlock, toBlock: blockNumber } as const;
  const [block, sats, totalAssets, insuranceAssets, reserved, freeAssets, nav, unrealisedTraderPnl, totalSupply, decimals, maxUtilisationBps, lpCooldownSec, inflows, profits, debts] =
    await Promise.all([
      c.getBlock({ blockNumber }),
      c.readContract({ ...pl, functionName: "asset", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "totalAssets", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "insuranceAssets", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "reserved", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "freeAssets", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "nav", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "unrealisedTraderPnl", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "totalSupply", ...at(blockNumber) }),
      c.readContract({ ...pl, functionName: "decimals", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "maxUtilisationBps", ...at(blockNumber) }),
      c.readContract({ ...rc, functionName: "lpCooldownSec", ...at(blockNumber) }),
      c.getLogs({ ...range, event: inflowEvent } as never) as unknown as Promise<{ args: { kind: number; toLp: bigint; toInsurance: bigint } }[]>,
      c.getLogs({ ...range, event: profitEvent } as never) as unknown as Promise<{ args: { profit: bigint } }[]>,
      c.getLogs({ ...range, event: badDebtEvent } as never) as unknown as Promise<
        { args: { requested: bigint; fromInsurance: bigint; fromLp: bigint; uncovered: bigint } }[]
      >,
    ]);
  const byKind = new Map<number, { kind: number; toLp: bigint; toInsurance: bigint }>();
  for (const l of inflows) {
    const k = Number(l.args.kind);
    const e = byKind.get(k) ?? { kind: k, toLp: 0n, toInsurance: 0n };
    e.toLp += l.args.toLp;
    e.toInsurance += l.args.toInsurance;
    byKind.set(k, e);
  }
  const satsSymbol = await c.readContract({ address: sats as Address, abi: erc20Abi, functionName: "symbol", ...at(blockNumber) });
  const badDebt = { requested: 0n, fromInsurance: 0n, fromLp: 0n, uncovered: 0n };
  for (const d of debts) {
    badDebt.requested += d.args.requested;
    badDebt.fromInsurance += d.args.fromInsurance;
    badDebt.fromLp += d.args.fromLp;
    badDebt.uncovered += d.args.uncovered;
  }
  return {
    blockTimestamp: block.timestamp,
    sats: sats as Address,
    satsSymbol,
    totalAssets,
    insuranceAssets,
    reserved,
    freeAssets,
    nav,
    unrealisedTraderPnl,
    totalSupply,
    decimals: Number(decimals),
    maxUtilisationBps,
    lpCooldownSec,
    history: {
      fromBlock: a.fromBlock,
      toBlock: blockNumber,
      inflows: [...byKind.values()].sort((x, y) => x.kind - y.kind),
      profitPaid: profits.reduce((n, l) => n + l.args.profit, 0n),
      badDebt,
    },
  };
}

export async function readPoolAccount(
  c: Client,
  a: PoolAddresses,
  sats: Address,
  account: Address,
  blockNumber: bigint,
): Promise<PoolAccountSnapshot> {
  const pl = { address: a.pool, abi: SablePoolAbi } as const;
  const [satsBalance, satsAllowance, shares, logs] = await Promise.all([
    c.readContract({ address: sats, abi: erc20Abi, functionName: "balanceOf", args: [account], ...at(blockNumber) }),
    c.readContract({ address: sats, abi: erc20Abi, functionName: "allowance", args: [account, a.pool], ...at(blockNumber) }),
    c.readContract({ ...pl, functionName: "balanceOf", args: [account], ...at(blockNumber) }),
    c.getLogs({ address: a.pool, fromBlock: a.fromBlock, toBlock: blockNumber, event: wrEvent, args: { owner: account } } as never) as unknown as Promise<
      { args: { id: bigint } }[]
    >,
  ]);
  const reqs = await Promise.all(
    logs.map((l) => c.readContract({ ...pl, functionName: "withdrawalRequest", args: [l.args.id], ...at(blockNumber) })),
  );
  return {
    satsBalance,
    satsAllowance,
    shares,
    requests: reqs
      .map((r, i) => ({ id: logs[i]!.args.id, shares: r.shares, unlockTime: r.unlockTime }))
      .filter((r) => r.shares > 0n),
  };
}
