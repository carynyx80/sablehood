// Database schema (Drizzle). The indexer owns it and its migrations (apps/indexer/drizzle).
// The chains are the source of truth: everything here can be rebuilt (`reindex`, or re-running the
// Bitcoin watcher / reserves job).
//
// Conventions:
// - uint256 values are numeric(78,0) (Drizzle returns them as decimal strings); sats fit in bigint.
// - hex values are lowercase 0x-prefixed text. Bitcoin txids / block hashes are stored in INTERNAL byte
//   order (as the contracts see them), with display order alongside where users need it.
// - Projection tables (filled only from chain events by the indexer) have a text primary key `key`.
//   Reorg rollback deletes rows by key and replays the surviving events for those keys.
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const u256 = (name: string) => numeric(name, { precision: 78, scale: 0 });
const i256 = (name: string) => numeric(name, { precision: 78, scale: 0 });
const big = (name: string) => bigint(name, { mode: "number" });

// ------------------------------------------------------------------ indexer bookkeeping

export const indexerState = pgTable("indexer_state", {
  chainId: integer("chain_id").primaryKey(),
  cursorBlock: big("cursor_block").notNull(),
  cursorHash: text("cursor_hash"),
  headBlock: big("head_block"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Hashes of processed blocks inside (and just below) the provisional window, for reorg detection. */
export const indexerBlocks = pgTable(
  "indexer_blocks",
  {
    chainId: integer("chain_id").notNull(),
    number: big("number").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.chainId, t.number] })],
);

/** Every decoded log of an indexed contract. Projections are derived from these rows only. */
export const chainEvents = pgTable(
  "chain_events",
  {
    chainId: integer("chain_id").notNull(),
    blockNumber: big("block_number").notNull(),
    blockHash: text("block_hash").notNull(),
    blockTime: big("block_time").notNull(),
    txHash: text("tx_hash").notNull(),
    logIndex: integer("log_index").notNull(),
    address: text("address").notNull(),
    contract: text("contract").notNull(),
    event: text("event").notNull(),
    args: jsonb("args").notNull(),
    keys: text("keys").array().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.chainId, t.txHash, t.logIndex] }),
    index("chain_events_block_idx").on(t.chainId, t.blockNumber),
    index("chain_events_keys_idx").using("gin", t.keys),
  ],
);

// ------------------------------------------------------------------ projections: PQ core (Appendix Q)

/** PqGuard account state, one row per (contract, account): SableVault accounts and SablePerps margin accounts. */
export const vaultAccounts = pgTable("vault_accounts", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  contract: text("contract").notNull(), // SableVault | SablePerps
  account: text("account").notNull(),
  root: text("root"),
  closed: boolean("closed").notNull().default(false),
  exitNonce: big("exit_nonce"),
  exitTo: text("exit_to"),
  exitUnlockAt: big("exit_unlock_at"),
  exitExpiresAt: big("exit_expires_at"),
  exitState: text("exit_state").notNull().default("none"), // none | pending | cancelled | executed
  blockNumber: big("block_number").notNull(),
});

export const vaultMovements = pgTable(
  "vault_movements",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    account: text("account").notNull(),
    token: text("token").notNull(),
    kind: text("kind").notNull(), // deposit | withdraw | exit-transfer | closed-claim | surplus-sweep (account = zero address)
    amount: u256("amount").notNull(),
    to: text("to"),
    ok: boolean("ok"),
    leaf: integer("leaf"),
    txHash: text("tx_hash").notNull(),
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("vault_movements_account_idx").on(t.chainId, t.account)],
);

export const vaultKeysUsed = pgTable("vault_keys_used", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  contract: text("contract").notNull(),
  root: text("root").notNull(),
  leaf: integer("leaf").notNull(),
  action: integer("action").notNull(),
  blockNumber: big("block_number").notNull(),
});

/** Roots a PqGuard contract retired (rotated away or closed by an exit): never usable again. */
export const retiredRoots = pgTable("retired_roots", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  contract: text("contract").notNull(),
  account: text("account").notNull(),
  root: text("root").notNull(),
  blockNumber: big("block_number").notNull(),
});

export const routerState = pgTable("router_state", {
  key: text("key").primaryKey(), // "<chain>:verifier:<scheme>" | "<chain>:admin" | "<chain>:pendingAdmin"
  chainId: integer("chain_id").notNull(),
  value: text("value"),
  blockNumber: big("block_number").notNull(),
});

export const announcedRoots = pgTable("announced_roots", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  account: text("account").notNull(),
  root: text("root").notNull(),
  blockNumber: big("block_number").notNull(),
});

// ------------------------------------------------------------------ projections: bridge (section 6)

export const relayHeaders = pgTable(
  "relay_headers",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    hash: text("hash").notNull(),
    height: big("height").notNull(),
    parent: text("parent").notNull(),
    blockNumber: big("block_number").notNull(),
  },
  (t) => [index("relay_headers_height_idx").on(t.chainId, t.height)],
);

export const relayTip = pgTable("relay_tip", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  hash: text("hash").notNull(),
  height: big("height").notNull(),
  chainwork: u256("chainwork").notNull(),
  blockNumber: big("block_number").notNull(),
});

export const depositAddresses = pgTable(
  "deposit_addresses",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    account: text("account").notNull(),
    idx: big("idx").notNull(),
    scriptHash: text("script_hash"),
    requestedBlock: big("requested_block").notNull(),
    registeredBlock: big("registered_block"),
    blockNumber: big("block_number").notNull(),
  },
  (t) => [index("deposit_addresses_script_idx").on(t.chainId, t.scriptHash)],
);

export const btcDeposits = pgTable(
  "btc_deposits",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    depositId: big("deposit_id").notNull(),
    account: text("account").notNull(),
    txid: text("txid").notNull(), // internal byte order
    vout: integer("vout").notNull(),
    sats: big("sats").notNull(),
    btcBlockHash: text("btc_block_hash").notNull(),
    state: text("state").notNull(), // recorded | minted | queued | overcap | refunded
    queueReason: integer("queue_reason"),
    refundScript: text("refund_script"),
    refundTxid: text("refund_txid"),
    txHash: text("tx_hash").notNull(),
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("btc_deposits_account_idx").on(t.chainId, t.account), index("btc_deposits_outpoint_idx").on(t.chainId, t.txid, t.vout)],
);

export const withdrawals = pgTable(
  "withdrawals",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    withdrawalId: big("withdrawal_id").notNull(),
    account: text("account").notNull(),
    script: text("script").notNull(),
    sats: big("sats").notNull(),
    maxFeeSats: big("max_fee_sats").notNull(),
    requestedAt: big("requested_at").notNull(),
    state: text("state").notNull(), // pending | paid
    paidTxid: text("paid_txid"),
    paidVout: integer("paid_vout"),
    paidSats: big("paid_sats"),
    txHash: text("tx_hash").notNull(),
    blockNumber: big("block_number").notNull(),
  },
  (t) => [index("withdrawals_account_idx").on(t.chainId, t.account), index("withdrawals_state_idx").on(t.chainId, t.state)],
);

export const attestations = pgTable("attestations", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  attestationId: big("attestation_id").notNull(),
  btcHeight: big("btc_height").notNull(),
  btcBlockHash: text("btc_block_hash").notNull(),
  totalSats: u256("total_sats").notNull(),
  utxoSetRoot: text("utxo_set_root").notNull(),
  attestedAt: big("attested_at").notNull(),
  txHash: text("tx_hash").notNull(),
  blockNumber: big("block_number").notNull(),
});

export const reserveScripts = pgTable("reserve_scripts", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  scriptKeccak: text("script_keccak").notNull(),
  script: text("script").notNull(),
  descriptor: text("descriptor").notNull(),
  blockNumber: big("block_number").notNull(),
});

// ------------------------------------------------------------------ projections: perps (section 7)

export const markets = pgTable("markets", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  marketId: big("market_id").notNull(),
  name: text("name").notNull(),
  params: jsonb("params"),
  oracle: jsonb("oracle"),
  closeOnly: boolean("close_only").notNull().default(false),
  status: integer("status"), // ISableOracle.MarketStatus: 0 Open, 1 CloseOnly, 2 Frozen
  reasons: u256("reasons"),
  blockNumber: big("block_number").notNull(),
});

export const oracleRounds = pgTable(
  "oracle_rounds",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    marketId: big("market_id").notNull(),
    roundId: u256("round_id").notNull(),
    price: u256("price").notNull(),
    updatedAt: big("updated_at").notNull(),
    blockNumber: big("block_number").notNull(),
  },
  (t) => [index("oracle_rounds_market_time_idx").on(t.chainId, t.marketId, t.updatedAt)],
);

export const orders = pgTable(
  "orders",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    orderId: u256("order_id").notNull(),
    account: text("account").notNull(),
    marketId: big("market_id").notNull(),
    isLong: boolean("is_long").notNull(),
    sizeDelta: u256("size_delta").notNull(),
    collateralDelta: u256("collateral_delta").notNull(),
    acceptablePrice: u256("acceptable_price").notNull(),
    executionFee: u256("execution_fee").notNull(),
    kind: integer("kind").notNull(),
    requestTime: big("request_time").notNull(), // block time of requestOrder (= Order.requestTime)
    state: text("state").notNull(), // requested | executed | cancelled
    execPrice: u256("exec_price"),
    cancelReason: integer("cancel_reason"), // SablePerpsCalc.CancelReason (1 ByOwner, 2 Expired, ...)
    settledBy: text("settled_by"), // keeper that executed / cancelled, or the owner (ByOwner)
    settledTx: text("settled_tx"),
    blockNumber: big("block_number").notNull(),
  },
  (t) => [index("orders_account_idx").on(t.chainId, t.account), index("orders_state_idx").on(t.chainId, t.state)],
);

export const positions = pgTable(
  "positions",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    account: text("account").notNull(),
    marketId: big("market_id").notNull(),
    isLong: boolean("is_long").notNull(),
    size: u256("size").notNull(),
    entryPrice: u256("entry_price").notNull(),
    collateral: u256("collateral").notNull(),
    reserve: u256("reserve").notNull(),
    state: text("state").notNull(), // open | closed | liquidated
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("positions_account_idx").on(t.chainId, t.account)],
);

/** Every SablePerps position event (history for the UI): one row per log. Columns not carried by an event are null. */
export const positionEvents = pgTable(
  "position_events",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    account: text("account").notNull(),
    marketId: big("market_id").notNull(),
    kind: text("kind").notNull(), // opened | increased | decreased | closed | liquidated | settled | funding-shortfall
    isLong: boolean("is_long"),
    sizeDelta: u256("size_delta"),
    price: u256("price"),
    pnl: i256("pnl"),
    fee: u256("fee"),
    payout: u256("payout"),
    funding: i256("funding"), // settled: > 0 paid by the trader, < 0 received
    borrow: u256("borrow"),
    shortfall: u256("shortfall"),
    covered: u256("covered"),
    size: u256("size"),
    entryPrice: u256("entry_price"),
    collateral: u256("collateral"),
    reserve: u256("reserve"),
    txHash: text("tx_hash").notNull(),
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("position_events_account_idx").on(t.chainId, t.account, t.marketId)],
);

/** SablePerps margin account cash movements (free collateral in / out, exit payouts). */
export const marginMovements = pgTable(
  "margin_movements",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    account: text("account").notNull(),
    kind: text("kind").notNull(), // deposit | withdraw | exit-payout
    amount: u256("amount").notNull(),
    to: text("to"),
    withKey: boolean("with_key"),
    leaf: integer("leaf"),
    ok: boolean("ok"),
    txHash: text("tx_hash").notNull(),
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("margin_movements_account_idx").on(t.chainId, t.account)],
);

export const liquidations = pgTable("liquidations", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  account: text("account").notNull(),
  marketId: big("market_id").notNull(),
  liquidator: text("liquidator").notNull(),
  price: u256("price").notNull(),
  size: u256("size"),
  pnl: i256("pnl"),
  liquidatorReward: u256("liquidator_reward").notNull(),
  toPool: u256("to_pool").notNull(),
  badDebt: u256("bad_debt").notNull(),
  txHash: text("tx_hash").notNull(),
  blockNumber: big("block_number").notNull(),
  blockTime: big("block_time").notNull(),
});

export const funding = pgTable("funding", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  marketId: big("market_id").notNull(),
  rate: i256("rate").notNull(),
  fundingIndex: i256("funding_index").notNull(),
  borrowIndex: u256("borrow_index"),
  timestamp: big("timestamp").notNull(), // block time of the accrual (= MarketState.lastAccrual)
  blockNumber: big("block_number").notNull(),
});

/** LP withdrawal queue entries (request -> claimable after lpCooldown -> claimed / cancelled). */
export const poolEpochs = pgTable("pool_epochs", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  requestId: big("request_id").notNull(),
  owner: text("owner").notNull(),
  shares: u256("shares").notNull(),
  unlockTime: big("unlock_time").notNull(),
  state: text("state").notNull(), // queued | claimed | cancelled
  assets: u256("assets"),
  blockNumber: big("block_number").notNull(),
});

/** Realised pool ledger (deposits, inflows by kind, profit paid, bad debt) for /pool history. */
export const poolFlows = pgTable(
  "pool_flows",
  {
    key: text("key").primaryKey(),
    chainId: integer("chain_id").notNull(),
    kind: text("kind").notNull(),
    amountA: u256("amount_a").notNull(),
    amountB: u256("amount_b"),
    amountC: u256("amount_c"),
    blockNumber: big("block_number").notNull(),
    blockTime: big("block_time").notNull(),
  },
  (t) => [index("pool_flows_time_idx").on(t.chainId, t.blockTime)],
);

// ------------------------------------------------------------------ projections: governance (section 8)

export const proposals = pgTable("proposals", {
  key: text("key").primaryKey(),
  chainId: integer("chain_id").notNull(),
  proposalId: big("proposal_id").notNull(),
  kind: text("kind").notNull(), // call | guardian-rotation
  target: text("target"),
  selector: text("selector"),
  callData: text("call_data"),
  eta: big("eta").notNull(),
  state: text("state").notNull(), // proposed | queued | executed | cancelled
  blockNumber: big("block_number").notNull(),
});

// ------------------------------------------------------------------ Bitcoin observations (btc-watcher)
// Written by apps/btc-watcher, read by the relayer and the api. Not chain-event projections: the watcher
// rewrites them from its two sources on every pass.

export const btcHeadersObserved = pgTable("btc_headers_observed", {
  height: big("height").primaryKey(),
  hash: text("hash").notNull(), // internal byte order
  headerHex: text("header_hex").notNull(),
  prevHash: text("prev_hash").notNull(),
  agreed: boolean("agreed").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const btcPayments = pgTable(
  "btc_payments",
  {
    key: text("key").primaryKey(), // <txid internal>:<vout>
    txid: text("txid").notNull(),
    vout: integer("vout").notNull(),
    scriptHash: text("script_hash").notNull(),
    account: text("account").notNull(),
    valueSats: big("value_sats").notNull(),
    status: text("status").notNull(), // mempool | confirmed
    btcBlockHash: text("btc_block_hash"),
    btcHeight: big("btc_height"),
    txIndex: integer("tx_index"),
    rawTx: text("raw_tx"), // stripped serialization
    merkleProof: jsonb("merkle_proof"), // string[] internal order
    agreed: boolean("agreed").notNull().default(false),
    firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("btc_payments_account_idx").on(t.account)],
);

export const btcPayouts = pgTable("btc_payouts", {
  txid: text("txid").primaryKey(), // internal byte order
  btcBlockHash: text("btc_block_hash").notNull(),
  btcHeight: big("btc_height").notNull(),
  txIndex: integer("tx_index").notNull(),
  rawTx: text("raw_tx").notNull(),
  merkleProof: jsonb("merkle_proof").notNull(),
  withdrawalIds: jsonb("withdrawal_ids").notNull(), // number[]
  vouts: jsonb("vouts").notNull(), // number[]
  prevTxs: jsonb("prev_txs").notNull().default([]), // string[]: stripped txs whose outputs the payout spends (provePayout prevTxs)
  agreed: boolean("agreed").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const btcSourceStatus = pgTable("btc_source_status", {
  source: text("source").primaryKey(), // "core" | "second" | "compare"
  ok: boolean("ok").notNull(),
  height: big("height"),
  tipHash: text("tip_hash"),
  detail: text("detail"),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Reserve UTXO lists behind each attestation (apps/reserves). Published by the api for recomputation. */
export const reserveSnapshots = pgTable(
  "reserve_snapshots",
  {
    id: serial("id").primaryKey(),
    btcHeight: big("btc_height").notNull(),
    btcBlockHash: text("btc_block_hash").notNull(),
    totalSats: big("total_sats").notNull(),
    utxoSetRoot: text("utxo_set_root").notNull(),
    utxos: jsonb("utxos").notNull(),
    attestTx: text("attest_tx"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reserve_snapshots_root_idx").on(t.utxoSetRoot)],
);

/** Latest status report per service (the api's /v1/status reads these). */
export const serviceHeartbeats = pgTable("service_heartbeats", {
  service: text("service").primaryKey(),
  status: jsonb("status").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Projection tables keyed by `key`, by the name used in projection ops. */
export const PROJECTION_TABLES = {
  vault_accounts: vaultAccounts,
  vault_movements: vaultMovements,
  vault_keys_used: vaultKeysUsed,
  retired_roots: retiredRoots,
  router_state: routerState,
  announced_roots: announcedRoots,
  relay_headers: relayHeaders,
  relay_tip: relayTip,
  deposit_addresses: depositAddresses,
  btc_deposits: btcDeposits,
  withdrawals: withdrawals,
  attestations: attestations,
  reserve_scripts: reserveScripts,
  markets: markets,
  oracle_rounds: oracleRounds,
  orders: orders,
  positions: positions,
  position_events: positionEvents,
  margin_movements: marginMovements,
  liquidations: liquidations,
  funding: funding,
  pool_epochs: poolEpochs,
  pool_flows: poolFlows,
  proposals: proposals,
} as const;
export type ProjectionTable = keyof typeof PROJECTION_TABLES;
