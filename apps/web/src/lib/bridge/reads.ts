// Bridge and reserve reads, each run through dualRead (src/lib/dualRead.ts): both RPCs are read at the
// same block and the results compared. Callers sign only when the result is "agree".
import type { PublicClient } from "viem";
import { dualRead, type DualReadResult, type ReadSource } from "@/lib/dualRead";
import {
  BtcHeaderRelayAbi,
  DepositRegistryAbi,
  ReserveLedgerAbi,
  SableBridgeAbi,
  SableSatsAbi,
  depositState,
  mintBlocker,
  withdrawalState,
  type BridgeAddresses,
  type DepositState,
  type MintBlocker,
  type WithdrawalState,
} from "./contracts";
import { queuePosition, type BridgeParams, type QueuePosition } from "./state";

export type Source = ReadSource & { client: PublicClient };
type Addr = `0x${string}`;
type Hash = `0x${string}`;

/** Largest number of earlier withdrawals scanned for a queue position. */
export const QUEUE_SCAN_LIMIT = 100;
/** getLogs fallback when a node refuses one large range: windows of this many blocks, newest first. */
export const LOG_CHUNK = 10_000n;
export const LOG_MAX_CHUNKS = 50;

// ------------------------------------------------------------------------------------------ logs

export interface ScannedLogs<T> {
  items: T[];
  /** true when the fallback scan stopped before reaching fromBlock */
  truncated: boolean;
}

/** One getLogs over the whole range; if the node refuses it, newest-first windows of LOG_CHUNK blocks. */
export async function scanLogs<T>(get: (from: bigint, to: bigint) => Promise<T[]>, fromBlock: bigint, toBlock: bigint): Promise<ScannedLogs<T>> {
  if (toBlock < fromBlock) return { items: [], truncated: false };
  try {
    return { items: await get(fromBlock, toBlock), truncated: false };
  } catch {
    const out: T[][] = [];
    let hi = toBlock;
    for (let i = 0; i < LOG_MAX_CHUNKS; i++) {
      const lo = hi - LOG_CHUNK + 1n > fromBlock ? hi - LOG_CHUNK + 1n : fromBlock;
      out.unshift(await get(lo, hi));
      if (lo === fromBlock) return { items: out.flat(), truncated: false };
      hi = lo - 1n;
    }
    return { items: out.flat(), truncated: true };
  }
}

// ------------------------------------------------------------------------------------------ overview

export interface BridgeOverview {
  chainTime: bigint;
  params: BridgeParams;
  pausedUntil: bigint;
  availableMintCapacity: bigint;
  mintHeadroom: bigint;
  rateWindow: bigint;
  anyOverdue: boolean;
  queuedSats: bigint;
  unpaidWithdrawalSats: bigint;
  overCapUnrefundedSats: bigint;
  withdrawalCount: bigint;
  withdrawalCursor: bigint;
  /** why a minimum-size deposit proven now would be queued instead of minted */
  blocker: MintBlocker;
  totalSupply: bigint;
  reserveHealthy: boolean;
  bestHeight: bigint;
  bestTip: Hash;
}

export async function readOverview(source: Source, bn: bigint, a: BridgeAddresses): Promise<BridgeOverview> {
  const c = source.client;
  const b = { address: a.bridge, abi: SableBridgeAbi, blockNumber: bn } as const;
  const [block, p, pausedUntil, availableMintCapacity, mintHeadroom, rateWindow, anyOverdue, queuedSats, unpaid, overCap, wCount, wCursor, totalSupply, reserveHealthy, bestHeight, bestTip] =
    await Promise.all([
      c.getBlock({ blockNumber: bn }),
      c.readContract({ ...b, functionName: "params" }),
      c.readContract({ ...b, functionName: "pausedUntil" }),
      c.readContract({ ...b, functionName: "availableMintCapacity" }),
      c.readContract({ ...b, functionName: "mintHeadroom" }),
      c.readContract({ ...b, functionName: "RATE_WINDOW" }),
      c.readContract({ ...b, functionName: "anyOverdue" }),
      c.readContract({ ...b, functionName: "queuedSats" }),
      c.readContract({ ...b, functionName: "unpaidWithdrawalSats" }),
      c.readContract({ ...b, functionName: "overCapUnrefundedSats" }),
      c.readContract({ ...b, functionName: "withdrawalCount" }),
      c.readContract({ ...b, functionName: "withdrawalCursor" }),
      c.readContract({ address: a.sats, abi: SableSatsAbi, functionName: "totalSupply", blockNumber: bn }),
      c.readContract({ address: a.ledger, abi: ReserveLedgerAbi, functionName: "reserveHealthy", blockNumber: bn }),
      c.readContract({ address: a.relay, abi: BtcHeaderRelayAbi, functionName: "bestHeight", blockNumber: bn }),
      c.readContract({ address: a.relay, abi: BtcHeaderRelayAbi, functionName: "bestTip", blockNumber: bn }),
    ]);
  const blocker = await c.readContract({ ...b, functionName: "mintBlocker", args: [p.minDepositSats] });
  return {
    chainTime: block.timestamp,
    params: {
      minConf: p.minConf,
      minDepositSats: p.minDepositSats,
      perDepositCapSats: p.perDepositCapSats,
      mintLimitPer24hSats: p.mintLimitPer24hSats,
      globalSupplyCapSats: p.globalSupplyCapSats,
      minWithdrawalSats: p.minWithdrawalSats,
      payoutSlaSec: p.payoutSlaSec,
      pauseExpirySec: p.pauseExpirySec,
    },
    pausedUntil: BigInt(pausedUntil),
    availableMintCapacity,
    mintHeadroom,
    rateWindow,
    anyOverdue,
    queuedSats,
    unpaidWithdrawalSats: unpaid,
    overCapUnrefundedSats: overCap,
    withdrawalCount: wCount,
    withdrawalCursor: wCursor,
    blocker: mintBlocker(blocker),
    totalSupply,
    reserveHealthy,
    bestHeight,
    bestTip,
  };
}

// ------------------------------------------------------------------------------------------ relay

export interface BlockView {
  hash: Hash;
  known: boolean;
  inBestChain: boolean;
  height: bigint;
}

export async function readBlocks(c: PublicClient, bn: bigint, relay: Addr, hashes: readonly Hash[]): Promise<BlockView[]> {
  const r = { address: relay, abi: BtcHeaderRelayAbi, blockNumber: bn } as const;
  return Promise.all(
    hashes.map(async (hash) => {
      const known = await c.readContract({ ...r, functionName: "isKnown", args: [hash] });
      if (!known) return { hash, known, inBestChain: false, height: 0n };
      const [inBestChain, height] = await Promise.all([
        c.readContract({ ...r, functionName: "isInBestChain", args: [hash] }),
        c.readContract({ ...r, functionName: "heightOf", args: [hash] }),
      ]);
      return { hash, known, inBestChain, height };
    }),
  );
}

// ------------------------------------------------------------------------------------------ account

export interface DepositView {
  id: bigint;
  sats: bigint;
  vout: number;
  state: DepositState;
  txid: Hash;
  blockHash: Hash;
  /** Robinhood Chain transaction that recorded the proof */
  proofTx: Hash;
  /** Robinhood Chain transaction that minted a queued deposit, when it was minted later */
  mintTx: Hash | null;
  block: BlockView;
  /** mint blocker for this deposit's value right now (queued deposits only) */
  blocker: MintBlocker | null;
  refund: { script: Hash; maxFeeSats: bigint; paidTxid: Hash } | null;
}

export interface WithdrawalView {
  id: bigint;
  sats: bigint;
  maxFeeSats: bigint;
  requestedAt: bigint;
  state: WithdrawalState;
  script: Hash;
  paidTxid: Hash;
  requestTx: Hash;
  /** payout output and amount from the WithdrawalPaid event */
  paid: { vout: number; sats: bigint; proofTx: Hash } | null;
  queue: QueuePosition | null;
}

export interface AccountView {
  chainTime: bigint;
  depositInfo: { requested: boolean; index: number; scriptHash: Hash };
  balance: bigint;
  deposits: DepositView[];
  withdrawals: WithdrawalView[];
  logsTruncated: boolean;
}

export async function readAccount(source: Source, bn: bigint, a: BridgeAddresses, account: Addr): Promise<AccountView> {
  const c = source.client;
  const b = { address: a.bridge, abi: SableBridgeAbi, blockNumber: bn } as const;
  const [block, info, balance, cursor] = await Promise.all([
    c.getBlock({ blockNumber: bn }),
    c.readContract({ address: a.registry, abi: DepositRegistryAbi, functionName: "depositInfo", args: [account], blockNumber: bn }),
    c.readContract({ address: a.sats, abi: SableSatsAbi, functionName: "balanceOf", args: [account], blockNumber: bn }),
    c.readContract({ ...b, functionName: "withdrawalCursor" }),
  ]);

  const ev = (eventName: "DepositRecorded" | "QueuedDepositMinted" | "WithdrawalRequested" | "WithdrawalPaid", args?: Record<string, unknown>) =>
    scanLogs((from, to) => c.getContractEvents({ address: a.bridge, abi: SableBridgeAbi, eventName, args, fromBlock: from, toBlock: to } as never) as Promise<{ args: Record<string, unknown>; transactionHash: Hash }[]>, a.fromBlock, bn);
  const [recorded, requested] = await Promise.all([ev("DepositRecorded", { account }), ev("WithdrawalRequested", { account })]);

  const depositIds = recorded.items.map((l) => l.args.id as bigint);
  const minted = depositIds.length ? await ev("QueuedDepositMinted", { id: depositIds }) : { items: [], truncated: false };
  const deposits = await Promise.all(
    recorded.items.map(async (l) => {
      const id = l.args.id as bigint;
      const d = await c.readContract({ ...b, functionName: "getDeposit", args: [id] });
      const state = depositState(d.state);
      const [blockView] = await readBlocks(c, bn, a.relay, [d.blockHash]);
      const blocker = state === "queued" ? mintBlocker(await c.readContract({ ...b, functionName: "mintBlocker", args: [d.sats] })) : null;
      let refund: DepositView["refund"] = null;
      if (state === "overcap" || state === "refunded") {
        const r = await c.readContract({ ...b, functionName: "getRefund", args: [id] });
        refund = r.script === "0x" ? null : { script: r.script, maxFeeSats: r.maxFeeSats, paidTxid: r.paidTxid };
      }
      const mintLog = minted.items.find((m) => (m.args.id as bigint) === id);
      return { id, sats: d.sats, vout: d.vout, state, txid: d.txid, blockHash: d.blockHash, proofTx: l.transactionHash, mintTx: mintLog?.transactionHash ?? null, block: blockView!, blocker, refund };
    }),
  );

  const wIds = requested.items.map((l) => l.args.id as bigint);
  const paidLogs = wIds.length ? await ev("WithdrawalPaid", { id: wIds }) : { items: [], truncated: false };
  const raw = await Promise.all(wIds.map((id) => c.readContract({ ...b, functionName: "getWithdrawal", args: [id] })));
  // earlier withdrawals still pending, from the cursor (everything below it is paid) up to our highest pending id
  const pendingIds = wIds.filter((_, i) => withdrawalState(raw[i]!.state) === "pending");
  const top = pendingIds.length ? pendingIds.reduce((m, x) => (x > m ? x : m)) : 0n;
  const scanTo = top > cursor + BigInt(QUEUE_SCAN_LIMIT) ? cursor + BigInt(QUEUE_SCAN_LIMIT) : top;
  const scanIds: bigint[] = [];
  for (let id = cursor > 0n ? cursor : 1n; id < scanTo; id++) scanIds.push(id);
  const scanned = await Promise.all(scanIds.map(async (id) => ({ id, state: withdrawalState((await c.readContract({ ...b, functionName: "getWithdrawal", args: [id] })).state) })));

  const withdrawals: WithdrawalView[] = wIds.map((id, i) => {
    const w = raw[i]!;
    const state = withdrawalState(w.state);
    const p = paidLogs.items.find((l) => (l.args.id as bigint) === id);
    const queue = state === "pending" ? queuePosition(id, scanned, id <= scanTo) : null;
    return {
      id,
      sats: w.sats,
      maxFeeSats: w.maxFeeSats,
      requestedAt: w.requestedAt,
      state,
      script: w.script,
      paidTxid: w.paidTxid,
      requestTx: requested.items[i]!.transactionHash,
      paid: p ? { vout: Number(p.args.vout), sats: p.args.paidSats as bigint, proofTx: p.transactionHash } : null,
      queue,
    };
  });

  return {
    chainTime: block.timestamp,
    depositInfo: { requested: info[0], index: info[1], scriptHash: info[2] },
    balance,
    deposits: deposits.sort((x, y) => (x.id < y.id ? 1 : -1)),
    withdrawals: withdrawals.sort((x, y) => (x.id < y.id ? 1 : -1)),
    logsTruncated: recorded.truncated || requested.truncated || minted.truncated || paidLogs.truncated,
  };
}

// ------------------------------------------------------------------------------------------ reserves

export interface AttestationView {
  id: bigint;
  btcHeight: bigint;
  blockHash: Hash;
  totalSats: bigint;
  utxoSetRoot: Hash;
  tx: Hash;
  chainBlock: bigint;
}

export interface ReservesView {
  chainTime: bigint;
  latest: { exists: boolean; btcHeight: bigint; attestedAt: bigint; blockHash: Hash; totalSats: bigint; utxoSetRoot: Hash };
  status: { exists: boolean; covered: boolean; confirmed: boolean; fresh: boolean; attestedSats: bigint; owedSats: bigint };
  healthy: boolean;
  maxAttestationAge: bigint;
  attestedConfirmations: bigint;
  minConf: number;
  totalSupply: bigint;
  unpaidWithdrawalSats: bigint;
  queuedSats: bigint;
  overCapUnrefundedSats: bigint;
  reserveScriptCount: bigint;
  history: AttestationView[];
  scripts: { scriptKeccak: Hash; script: Hash; descriptor: string; tx: Hash }[];
  logsTruncated: boolean;
}

export async function readReserves(source: Source, bn: bigint, a: BridgeAddresses): Promise<ReservesView> {
  const c = source.client;
  const l = { address: a.ledger, abi: ReserveLedgerAbi, blockNumber: bn } as const;
  const b = { address: a.bridge, abi: SableBridgeAbi, blockNumber: bn } as const;
  const [block, count, rs, healthy, maxAge, supply, unpaid, queued, overCap, scriptCount, params] = await Promise.all([
    c.getBlock({ blockNumber: bn }),
    c.readContract({ ...l, functionName: "attestationCount" }),
    c.readContract({ ...l, functionName: "reserveStatus" }),
    c.readContract({ ...l, functionName: "reserveHealthy" }),
    c.readContract({ ...l, functionName: "maxAttestationAge" }),
    c.readContract({ address: a.sats, abi: SableSatsAbi, functionName: "totalSupply", blockNumber: bn }),
    c.readContract({ ...b, functionName: "unpaidWithdrawalSats" }),
    c.readContract({ ...b, functionName: "queuedSats" }),
    c.readContract({ ...b, functionName: "overCapUnrefundedSats" }),
    c.readContract({ ...l, functionName: "reserveScriptCount" }),
    c.readContract({ ...b, functionName: "params" }),
  ]);
  const exists = count > 0n;
  const att = exists ? await c.readContract({ ...l, functionName: "latestAttestation" }) : null;
  const confirmations = att ? await c.readContract({ address: a.relay, abi: BtcHeaderRelayAbi, functionName: "confirmations", args: [att.blockHash], blockNumber: bn }) : 0n;

  const ev = (eventName: "Attested" | "ReserveScriptAdded") =>
    scanLogs((from, to) => c.getContractEvents({ address: a.ledger, abi: ReserveLedgerAbi, eventName, fromBlock: from, toBlock: to } as never) as Promise<{ args: Record<string, unknown>; transactionHash: Hash; blockNumber: bigint }[]>, a.fromBlock, bn);
  const [attested, added] = await Promise.all([ev("Attested"), ev("ReserveScriptAdded")]);

  const zero = `0x${"00".repeat(32)}` as Hash;
  return {
    chainTime: block.timestamp,
    latest: att
      ? { exists: true, btcHeight: att.btcHeight, attestedAt: att.attestedAt, blockHash: att.blockHash, totalSats: att.totalSats, utxoSetRoot: att.utxoSetRoot }
      : { exists: false, btcHeight: 0n, attestedAt: 0n, blockHash: zero, totalSats: 0n, utxoSetRoot: zero },
    status: { exists: rs[0], covered: rs[1], confirmed: rs[2], fresh: rs[3], attestedSats: rs[4], owedSats: rs[5] },
    healthy,
    maxAttestationAge: maxAge,
    attestedConfirmations: confirmations,
    minConf: params.minConf,
    totalSupply: supply,
    unpaidWithdrawalSats: unpaid,
    queuedSats: queued,
    overCapUnrefundedSats: overCap,
    reserveScriptCount: scriptCount,
    history: attested.items.map((e) => ({
      id: e.args.id as bigint,
      btcHeight: e.args.btcHeight as bigint,
      blockHash: e.args.blockHash as Hash,
      totalSats: e.args.totalSats as bigint,
      utxoSetRoot: e.args.utxoSetRoot as Hash,
      tx: e.transactionHash,
      chainBlock: e.blockNumber,
    })),
    scripts: added.items.map((e) => ({ scriptKeccak: e.args.scriptKeccak as Hash, script: e.args.script as Hash, descriptor: e.args.descriptor as string, tx: e.transactionHash })),
    logsTruncated: attested.truncated || added.truncated,
  };
}

// ------------------------------------------------------------------------------------------ runners

export const dualOverview = (sources: Source[], a: BridgeAddresses): Promise<DualReadResult<BridgeOverview>> => dualRead((s, bn) => readOverview(s, bn, a), sources);
export const dualAccount = (sources: Source[], a: BridgeAddresses, account: Addr): Promise<DualReadResult<AccountView>> =>
  dualRead((s, bn) => readAccount(s, bn, a, account), sources);
export const dualReserves = (sources: Source[], a: BridgeAddresses): Promise<DualReadResult<ReservesView>> => dualRead((s, bn) => readReserves(s, bn, a), sources);
export const dualBlocks = (sources: Source[], a: BridgeAddresses, hashes: Hash[]): Promise<DualReadResult<{ bestHeight: bigint; minConf: number; blocks: BlockView[] }>> =>
  dualRead(async (s, bn) => {
    const [bestHeight, params, blocks] = await Promise.all([
      s.client.readContract({ address: a.relay, abi: BtcHeaderRelayAbi, functionName: "bestHeight", blockNumber: bn }),
      s.client.readContract({ address: a.bridge, abi: SableBridgeAbi, functionName: "params", blockNumber: bn }),
      readBlocks(s.client, bn, a.relay, hashes),
    ]);
    return { bestHeight, minConf: params.minConf, blocks };
  }, sources);
