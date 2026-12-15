// Event -> projection ops. Pure functions of (event, lookups): they never read the chain.
// Every op is an absolute upsert/update so applying an event's ops is idempotent, and a projection row is
// always identified by (table, key). Each event records the keys it touched; reorg rollback deletes
// those rows and replays the surviving events that touched them, in chain order.
import { hexToString, trim } from "viem";
import type { ProjectionTable } from "./schema";

export interface DecodedEvent {
  chainId: number;
  blockNumber: number;
  blockHash: string;
  blockTime: number;
  txHash: string;
  logIndex: number;
  address: string;
  contract: string;
  event: string;
  /** decoded args, JSON-safe: bigint -> decimal string, hex lowercased */
  args: Record<string, unknown>;
}

export interface StoredEvent extends DecodedEvent {
  keys: string[];
}

export type Op =
  | { kind: "upsert"; table: ProjectionTable; key: string; row: Record<string, unknown> }
  | { kind: "update"; table: ProjectionTable; key: string; patch: Record<string, unknown> };

export interface ProjectionCtx {
  /** Key of the first row of `table` whose columns equal `where` (TS property names), or null. */
  findKey(table: ProjectionTable, where: Record<string, string | number | boolean>): Promise<string | null>;
}

export interface Projection {
  ops: Op[];
}

/** "<table>|<key>" identifiers stored on each event for rollback. */
export const keyRef = (table: ProjectionTable, key: string) => `${table}|${key}`;
export function parseKeyRef(ref: string): { table: ProjectionTable; key: string } {
  const i = ref.indexOf("|");
  return { table: ref.slice(0, i) as ProjectionTable, key: ref.slice(i + 1) };
}
export const refsOf = (ops: Op[]) => [...new Set(ops.map((o) => keyRef(o.table, o.key)))];

// ------------------------------------------------------------------ arg helpers

const s = (v: unknown): string => (typeof v === "string" ? v : typeof v === "bigint" ? v.toString() : String(v));
const lo = (v: unknown): string => s(v).toLowerCase();
const n = (v: unknown): number => {
  const x = Number(s(v));
  if (!Number.isSafeInteger(x)) throw new Error(`value ${s(v)} is not a safe integer`);
  return x;
};
const b = (v: unknown): boolean => v === true || v === "true";
const k = (ev: DecodedEvent, ...parts: (string | number)[]) => [ev.chainId, ...parts].join(":").toLowerCase();
const logKey = (ev: DecodedEvent) => k(ev, ev.txHash, ev.logIndex);
const bytes32ToName = (h: string): string => {
  try {
    return hexToString(trim(h as `0x${string}`, { dir: "right" }));
  } catch {
    return h;
  }
};

const up = (table: ProjectionTable, key: string, row: Record<string, unknown>): Op => ({ kind: "upsert", table, key, row });
const upd = (table: ProjectionTable, key: string, patch: Record<string, unknown>): Op => ({ kind: "update", table, key, patch });

type Handler = (ev: DecodedEvent, a: Record<string, unknown>, ctx: ProjectionCtx) => Promise<Op[]> | Op[];

// ------------------------------------------------------------------ PQ core (PqGuard: SableVault and SablePerps margin)

/** PqGuard events, emitted identically by SableVault and SablePerps (margin accounts); rows keyed by contract. */
const pqGuardHandlers: Record<string, Handler> = {
  RootSet: (ev, a) => [
    up("vault_accounts", k(ev, ev.contract, lo(a.account)), {
      chainId: ev.chainId, contract: ev.contract, account: lo(a.account), root: lo(a.root), blockNumber: ev.blockNumber,
    }),
  ],
  RootRotated: (ev, a) => [
    upd("vault_accounts", k(ev, ev.contract, lo(a.account)), {
      root: lo(a.newRoot), exitState: "none", exitNonce: null, exitTo: null, exitUnlockAt: null, exitExpiresAt: null,
      blockNumber: ev.blockNumber,
    }),
  ],
  // Emitted after RootRotated (old root) and before ExitExecuted (closing root): the current root column is
  // maintained by those two events; this records that the root can never be used again.
  RootRetired: (ev, a) => [
    up("retired_roots", k(ev, ev.contract, lo(a.root)), {
      chainId: ev.chainId, contract: ev.contract, account: lo(a.account), root: lo(a.root), blockNumber: ev.blockNumber,
    }),
  ],
  KeyUsed: (ev, a) => [
    up("vault_keys_used", k(ev, ev.contract, lo(a.root), n(a.leaf)), {
      chainId: ev.chainId, contract: ev.contract, root: lo(a.root), leaf: n(a.leaf), action: n(a.action), blockNumber: ev.blockNumber,
    }),
  ],
  ExitRequested: (ev, a) => [
    upd("vault_accounts", k(ev, ev.contract, lo(a.account)), {
      exitState: "pending", exitNonce: n(a.nonce), exitTo: lo(a.to), exitUnlockAt: n(a.unlockAt), exitExpiresAt: n(a.expiresAt),
      blockNumber: ev.blockNumber,
    }),
  ],
  ExitCancelled: (ev, a) =>
    b(a.wasPending)
      ? [upd("vault_accounts", k(ev, ev.contract, lo(a.account)), { exitState: "cancelled", blockNumber: ev.blockNumber })]
      : [],
  ExitExecuted: (ev, a) => [
    upd("vault_accounts", k(ev, ev.contract, lo(a.account)), { exitState: "executed", closed: true, root: null, blockNumber: ev.blockNumber }),
  ],
};

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const vaultHandlers: Record<string, Handler> = {
  ...pqGuardHandlers,
  Deposited: (ev, a) => [movement(ev, a, "deposit")],
  Withdrawn: (ev, a) => [movement(ev, a, "withdraw")],
  ExitTransfer: (ev, a) => [movement(ev, a, "exit-transfer")],
  ClosedClaim: (ev, a) => [movement(ev, a, "closed-claim")],
  // owner sweep of tokens sent to the vault outside deposit(): not an account movement
  SurplusSwept: (ev, a) => [movement(ev, { ...a, account: ZERO_ADDRESS }, "surplus-sweep")],
};

function movement(ev: DecodedEvent, a: Record<string, unknown>, kind: string): Op {
  return up("vault_movements", logKey(ev), {
    chainId: ev.chainId, account: lo(a.account), token: lo(a.token), kind, amount: s(a.amount),
    to: a.to === undefined ? null : lo(a.to), ok: a.ok === undefined ? null : b(a.ok),
    leaf: a.leaf === undefined ? null : n(a.leaf), txHash: ev.txHash, blockNumber: ev.blockNumber, blockTime: ev.blockTime,
  });
}

const routerHandlers: Record<string, Handler> = {
  VerifierSet: (ev, a) => [up("router_state", k(ev, "verifier", n(a.scheme)), { chainId: ev.chainId, value: lo(a.impl), blockNumber: ev.blockNumber })],
  AdminTransferStarted: (ev, a) => [up("router_state", k(ev, "pendingAdmin"), { chainId: ev.chainId, value: lo(a.to), blockNumber: ev.blockNumber })],
  AdminTransferred: (ev, a) => [
    up("router_state", k(ev, "admin"), { chainId: ev.chainId, value: lo(a.to), blockNumber: ev.blockNumber }),
    up("router_state", k(ev, "pendingAdmin"), { chainId: ev.chainId, value: null, blockNumber: ev.blockNumber }),
  ],
};

const keysHandlers: Record<string, Handler> = {
  RootAnnounced: (ev, a) => [
    up("announced_roots", k(ev, lo(a.account)), { chainId: ev.chainId, account: lo(a.account), root: lo(a.root), blockNumber: ev.blockNumber }),
  ],
};

// ------------------------------------------------------------------ bridge

const relayHandlers: Record<string, Handler> = {
  HeaderStored: (ev, a) => [
    up("relay_headers", k(ev, lo(a.blockHash)), {
      chainId: ev.chainId, hash: lo(a.blockHash), height: n(a.height), parent: lo(a.parent), blockNumber: ev.blockNumber,
    }),
  ],
  NewBestTip: (ev, a) => [
    up("relay_tip", k(ev, "tip"), { chainId: ev.chainId, hash: lo(a.blockHash), height: n(a.height), chainwork: s(a.chainwork), blockNumber: ev.blockNumber }),
  ],
};

const registryHandlers: Record<string, Handler> = {
  AddressRequested: (ev, a) => [
    up("deposit_addresses", k(ev, lo(a.account)), {
      chainId: ev.chainId, account: lo(a.account), idx: n(a.index), scriptHash: null, requestedBlock: ev.blockNumber,
      registeredBlock: null, blockNumber: ev.blockNumber,
    }),
  ],
  ScriptRegistered: (ev, a) => [
    upd("deposit_addresses", k(ev, lo(a.account)), { scriptHash: lo(a.scriptHash), registeredBlock: ev.blockNumber, blockNumber: ev.blockNumber }),
  ],
};

const bridgeHandlers: Record<string, Handler> = {
  DepositRecorded: (ev, a) => [
    up("btc_deposits", k(ev, n(a.id)), {
      chainId: ev.chainId, depositId: n(a.id), account: lo(a.account), txid: lo(a.txid), vout: n(a.vout), sats: n(a.sats),
      btcBlockHash: lo(a.blockHash), state: "recorded", queueReason: null, refundScript: null, refundTxid: null,
      txHash: ev.txHash, blockNumber: ev.blockNumber, blockTime: ev.blockTime,
    }),
  ],
  // Emitted by every mint (direct or queued); carries the outpoint, not the id.
  Deposited: async (ev, a, ctx) => {
    const key = await ctx.findKey("btc_deposits", { chainId: ev.chainId, txid: lo(a.txid), vout: n(a.vout) });
    return key ? [upd("btc_deposits", key, { state: "minted", queueReason: null, blockNumber: ev.blockNumber })] : [];
  },
  DepositQueued: (ev, a) => [upd("btc_deposits", k(ev, n(a.id)), { state: "queued", queueReason: n(a.reason), blockNumber: ev.blockNumber })],
  QueuedDepositMinted: (ev, a) => [upd("btc_deposits", k(ev, n(a.id)), { state: "minted", queueReason: null, blockNumber: ev.blockNumber })],
  DepositOverCap: (ev, a) => [upd("btc_deposits", k(ev, n(a.id)), { state: "overcap", blockNumber: ev.blockNumber })],
  RefundRequested: (ev, a) => [upd("btc_deposits", k(ev, n(a.depositId)), { refundScript: lo(a.script), blockNumber: ev.blockNumber })],
  DepositRefunded: (ev, a) => [upd("btc_deposits", k(ev, n(a.depositId)), { state: "refunded", refundTxid: lo(a.txid), blockNumber: ev.blockNumber })],
  WithdrawalRequested: (ev, a) => [
    up("withdrawals", k(ev, n(a.id)), {
      chainId: ev.chainId, withdrawalId: n(a.id), account: lo(a.account), script: lo(a.script), sats: n(a.sats),
      maxFeeSats: n(a.maxFeeSats), requestedAt: ev.blockTime, state: "pending", paidTxid: null, paidVout: null, paidSats: null,
      txHash: ev.txHash, blockNumber: ev.blockNumber,
    }),
  ],
  WithdrawalPaid: (ev, a) => [
    upd("withdrawals", k(ev, n(a.id)), { state: "paid", paidTxid: lo(a.txid), paidVout: n(a.vout), paidSats: n(a.paidSats), blockNumber: ev.blockNumber }),
  ],
};

const ledgerHandlers: Record<string, Handler> = {
  Attested: (ev, a) => [
    up("attestations", k(ev, n(a.id)), {
      chainId: ev.chainId, attestationId: n(a.id), btcHeight: n(a.btcHeight), btcBlockHash: lo(a.blockHash), totalSats: s(a.totalSats),
      utxoSetRoot: lo(a.utxoSetRoot), attestedAt: ev.blockTime, txHash: ev.txHash, blockNumber: ev.blockNumber,
    }),
  ],
  ReserveScriptAdded: (ev, a) => [
    up("reserve_scripts", k(ev, lo(a.scriptKeccak)), {
      chainId: ev.chainId, scriptKeccak: lo(a.scriptKeccak), script: lo(a.script), descriptor: s(a.descriptor), blockNumber: ev.blockNumber,
    }),
  ],
};

// ------------------------------------------------------------------ perps building blocks

const riskHandlers: Record<string, Handler> = {
  MarketAdded: (ev, a) => [
    up("markets", k(ev, n(a.marketId)), {
      chainId: ev.chainId, marketId: n(a.marketId), name: bytes32ToName(lo(a.name)), params: a.params, oracle: a.oracle,
      closeOnly: false, status: null, reasons: null, blockNumber: ev.blockNumber,
    }),
  ],
  MarketParamsUpdated: (ev, a) => [upd("markets", k(ev, n(a.marketId)), { params: a.newParams, blockNumber: ev.blockNumber })],
  OracleConfigUpdated: (ev, a) => [upd("markets", k(ev, n(a.marketId)), { oracle: a.newConfig, blockNumber: ev.blockNumber })],
  CloseOnlySet: (ev, a) => [upd("markets", k(ev, n(a.marketId)), { closeOnly: b(a.newValue), blockNumber: ev.blockNumber })],
};

const oracleHandlers: Record<string, Handler> = {
  PriceAccepted: (ev, a) => [
    up("oracle_rounds", k(ev, n(a.marketId), s(a.roundId)), {
      chainId: ev.chainId, marketId: n(a.marketId), roundId: s(a.roundId), price: s(a.price), updatedAt: n(a.updatedAt), blockNumber: ev.blockNumber,
    }),
  ],
  MarketStatusChanged: (ev, a) => [
    upd("markets", k(ev, n(a.marketId)), { status: n(a.newStatus), reasons: s(a.reasons), blockNumber: ev.blockNumber }),
  ],
};

const INFLOW = ["trading-fees", "trader-loss", "funding", "borrow", "liquidation"];
const flow = (ev: DecodedEvent, kind: string, x: unknown, y?: unknown, z?: unknown): Op =>
  up("pool_flows", logKey(ev), {
    chainId: ev.chainId, kind, amountA: s(x), amountB: y === undefined ? null : s(y), amountC: z === undefined ? null : s(z),
    blockNumber: ev.blockNumber, blockTime: ev.blockTime,
  });

const poolHandlers: Record<string, Handler> = {
  Deposit: (ev, a) => [flow(ev, "lp-deposit", a.assets, a.shares)],
  WithdrawalRequested: (ev, a) => [
    up("pool_epochs", k(ev, n(a.id)), {
      chainId: ev.chainId, requestId: n(a.id), owner: lo(a.owner), shares: s(a.shares), unlockTime: n(a.unlockTime), state: "queued",
      assets: null, blockNumber: ev.blockNumber,
    }),
  ],
  WithdrawalCancelled: (ev, a) => [upd("pool_epochs", k(ev, n(a.id)), { state: "cancelled", blockNumber: ev.blockNumber })],
  WithdrawalClaimed: (ev, a) => [
    upd("pool_epochs", k(ev, n(a.id)), { state: "claimed", assets: s(a.assets), blockNumber: ev.blockNumber }),
    flow(ev, "lp-withdrawal", a.assets, a.sharesBurned),
  ],
  ProfitPaid: (ev, a) => [flow(ev, "trader-profit", a.profit, a.released)],
  Inflow: (ev, a) => [flow(ev, INFLOW[n(a.kind)] ?? `inflow-${n(a.kind)}`, a.toLp, a.toInsurance)],
  BadDebtCovered: (ev, a) => [flow(ev, "bad-debt", a.requested, a.fromInsurance, a.fromLp)],
};

// SablePerps (docs/perps-integration.md section 9.3). Positions are keyed by (account, market), orders by id.
// Position events carry absolute size / collateral / reserve after the change, so every op is absolute.
const posKey = (ev: DecodedEvent, a: Record<string, unknown>) => k(ev, lo(a.account), n(a.market));
const posEvent = (ev: DecodedEvent, a: Record<string, unknown>, kind: string, fields: Record<string, unknown>): Op =>
  up("position_events", logKey(ev), {
    chainId: ev.chainId, account: lo(a.account), marketId: n(a.market), kind,
    isLong: null, sizeDelta: null, price: null, pnl: null, fee: null, payout: null, funding: null, borrow: null,
    shortfall: null, covered: null, size: null, entryPrice: null, collateral: null, reserve: null,
    ...fields,
    txHash: ev.txHash, blockNumber: ev.blockNumber, blockTime: ev.blockTime,
  });
const margin = (ev: DecodedEvent, a: Record<string, unknown>, kind: string, f: { to?: unknown; withKey?: unknown; leaf?: unknown; ok?: unknown }): Op =>
  up("margin_movements", logKey(ev), {
    chainId: ev.chainId, account: lo(a.account), kind, amount: s(a.amount),
    to: f.to === undefined ? null : lo(f.to), withKey: f.withKey === undefined ? null : b(f.withKey),
    leaf: f.leaf === undefined ? null : n(f.leaf), ok: f.ok === undefined ? null : b(f.ok),
    txHash: ev.txHash, blockNumber: ev.blockNumber, blockTime: ev.blockTime,
  });

const perpsHandlers: Record<string, Handler> = {
  ...pqGuardHandlers, // margin quantum mode
  CollateralDeposited: (ev, a) => [margin(ev, a, "deposit", {})],
  CollateralWithdrawn: (ev, a) => [margin(ev, a, "withdraw", { to: a.to, withKey: a.withKey, leaf: b(a.withKey) ? a.leaf : undefined })],
  ExitPayout: (ev, a) => [margin(ev, a, "exit-payout", { to: a.to, ok: a.ok })],
  OrderRequested: (ev, a) => [
    up("orders", k(ev, s(a.id)), {
      chainId: ev.chainId, orderId: s(a.id), account: lo(a.account), marketId: n(a.market), isLong: b(a.isLong),
      sizeDelta: s(a.sizeDelta), collateralDelta: s(a.collateralDelta), acceptablePrice: s(a.acceptablePrice),
      executionFee: s(a.executionFee), kind: n(a.kind), requestTime: ev.blockTime, state: "requested", execPrice: null,
      cancelReason: null, settledBy: null, settledTx: null, blockNumber: ev.blockNumber,
    }),
  ],
  OrderExecuted: (ev, a) => [
    upd("orders", k(ev, s(a.id)), { state: "executed", execPrice: s(a.price), settledBy: lo(a.keeper), settledTx: ev.txHash, blockNumber: ev.blockNumber }),
  ],
  OrderCancelled: (ev, a) => [
    upd("orders", k(ev, s(a.id)), { state: "cancelled", cancelReason: n(a.reason), settledBy: lo(a.by), settledTx: ev.txHash, blockNumber: ev.blockNumber }),
  ],
  PositionOpened: (ev, a) => [
    up("positions", posKey(ev, a), {
      chainId: ev.chainId, account: lo(a.account), marketId: n(a.market), isLong: b(a.isLong), size: s(a.size),
      entryPrice: s(a.entry), collateral: s(a.collateral), reserve: s(a.reserve), state: "open",
      blockNumber: ev.blockNumber, blockTime: ev.blockTime,
    }),
    posEvent(ev, a, "opened", {
      isLong: b(a.isLong), sizeDelta: s(a.size), price: s(a.entry), fee: s(a.fee), size: s(a.size), entryPrice: s(a.entry),
      collateral: s(a.collateral), reserve: s(a.reserve),
    }),
  ],
  PositionIncreased: (ev, a) => [
    upd("positions", posKey(ev, a), {
      size: s(a.size), entryPrice: s(a.entry), collateral: s(a.collateral), reserve: s(a.reserve), state: "open",
      blockNumber: ev.blockNumber, blockTime: ev.blockTime,
    }),
    posEvent(ev, a, "increased", {
      sizeDelta: s(a.sizeDelta), price: s(a.price), fee: s(a.fee), size: s(a.size), entryPrice: s(a.entry),
      collateral: s(a.collateral), reserve: s(a.reserve),
    }),
  ],
  PositionDecreased: (ev, a) => [
    upd("positions", posKey(ev, a), {
      size: s(a.size), collateral: s(a.collateral), reserve: s(a.reserve), blockNumber: ev.blockNumber, blockTime: ev.blockTime,
    }),
    posEvent(ev, a, "decreased", {
      sizeDelta: s(a.sizeDelta), price: s(a.price), pnl: s(a.pnl), fee: s(a.fee), payout: s(a.payout), size: s(a.size),
      collateral: s(a.collateral), reserve: s(a.reserve),
    }),
  ],
  PositionClosed: (ev, a) => [
    upd("positions", posKey(ev, a), { size: "0", collateral: "0", reserve: "0", state: "closed", blockNumber: ev.blockNumber, blockTime: ev.blockTime }),
    posEvent(ev, a, "closed", { price: s(a.price), pnl: s(a.pnl), fee: s(a.fee), payout: s(a.payout), size: "0", collateral: "0", reserve: "0" }),
  ],
  PositionSettled: (ev, a) => [posEvent(ev, a, "settled", { funding: s(a.funding), borrow: s(a.borrow) })],
  FundingShortfall: (ev, a) => [posEvent(ev, a, "funding-shortfall", { shortfall: s(a.shortfall), covered: s(a.covered) })],
  Liquidated: (ev, a) => [
    up("liquidations", logKey(ev), {
      chainId: ev.chainId, account: lo(a.account), marketId: n(a.market), liquidator: lo(a.liquidator), price: s(a.price),
      size: s(a.size), pnl: s(a.pnl), liquidatorReward: s(a.liquidatorReward), toPool: s(a.toPool), badDebt: s(a.badDebt),
      txHash: ev.txHash, blockNumber: ev.blockNumber, blockTime: ev.blockTime,
    }),
    upd("positions", posKey(ev, a), { size: "0", collateral: "0", reserve: "0", state: "liquidated", blockNumber: ev.blockNumber, blockTime: ev.blockTime }),
    posEvent(ev, a, "liquidated", { sizeDelta: s(a.size), price: s(a.price), pnl: s(a.pnl), size: "0", collateral: "0", reserve: "0" }),
  ],
  FundingUpdated: (ev, a) => [
    up("funding", logKey(ev), {
      chainId: ev.chainId, marketId: n(a.market), rate: s(a.rate), fundingIndex: s(a.fundingIndex), borrowIndex: s(a.borrowIndex),
      timestamp: ev.blockTime, blockNumber: ev.blockNumber,
    }),
  ],
  // FundingToPool(amount) is not projected: the same sats arrive as SablePool.Inflow(Funding), which pool_flows
  // already records. The event stays in chain_events.
};

/**
 * Events that are stored in chain_events but deliberately not projected, with the reason. Every event of an
 * indexed contract's ABI is either handled or listed here (test/projections.test.ts checks this for the PQ
 * core and SablePerps).
 */
export const UNPROJECTED: Record<string, Record<string, string>> = {
  SablePerps: { FundingToPool: "same sats as SablePool.Inflow(Funding) in pool_flows" },
};

// ------------------------------------------------------------------ governance

const governorHandlers: Record<string, Handler> = {
  Proposed: (ev, a) => [
    up("proposals", k(ev, n(a.id)), {
      chainId: ev.chainId, proposalId: n(a.id), kind: "call", target: lo(a.target), selector: lo(a.selector), callData: lo(a.callData),
      eta: n(a.eta), state: "proposed", blockNumber: ev.blockNumber,
    }),
  ],
  GuardianRotationProposed: (ev, a) => [
    up("proposals", k(ev, n(a.id)), {
      chainId: ev.chainId, proposalId: n(a.id), kind: "guardian-rotation", target: null, selector: null, callData: lo(a.newRoot),
      eta: n(a.eta), state: "proposed", blockNumber: ev.blockNumber,
    }),
  ],
  Queued: (ev, a) => [upd("proposals", k(ev, n(a.id)), { state: "queued", blockNumber: ev.blockNumber })],
  Executed: (ev, a) => [upd("proposals", k(ev, n(a.id)), { state: "executed", blockNumber: ev.blockNumber })],
  GuardianRotated: (ev, a) => [upd("proposals", k(ev, n(a.id)), { state: "executed", blockNumber: ev.blockNumber })],
  Cancelled: (ev, a) => [upd("proposals", k(ev, n(a.id)), { state: "cancelled", blockNumber: ev.blockNumber })],
};

/** Handlers per deployments.json contract name. Contracts not listed here are not indexed. */
export const HANDLERS: Record<string, Record<string, Handler>> = {
  SableVault: vaultHandlers,
  SableVerifierRouter: routerHandlers,
  SableKeys: keysHandlers,
  BtcHeaderRelay: relayHandlers,
  DepositRegistry: registryHandlers,
  SableBridge: bridgeHandlers,
  ReserveLedger: ledgerHandlers,
  SableRiskConfig: riskHandlers,
  SableOracle: oracleHandlers,
  SablePool: poolHandlers,
  SablePerps: perpsHandlers,
  SableGovernor: governorHandlers,
};

/** Ops for one event (no ops for events without a handler: they are still stored in chain_events). */
export async function project(ev: DecodedEvent, ctx: ProjectionCtx): Promise<Op[]> {
  const h = HANDLERS[ev.contract]?.[ev.event];
  return h ? await h(ev, ev.args, ctx) : [];
}
