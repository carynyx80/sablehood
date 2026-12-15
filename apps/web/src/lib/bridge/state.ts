// Pure helpers over values read from the bridge contracts. Every input comes from a chain read; these
// functions only combine them (pause expiry, token bucket, confirmations, payout queue, overdue).

export interface BridgeParams {
  minConf: number;
  minDepositSats: bigint;
  perDepositCapSats: bigint;
  mintLimitPer24hSats: bigint;
  globalSupplyCapSats: bigint;
  minWithdrawalSats: bigint;
  payoutSlaSec: number;
  pauseExpirySec: number;
}

export interface PauseInfo {
  paused: boolean;
  /** unix seconds; null when not paused */
  until: number | null;
  /** seconds until the pause expires on its own; null when not paused */
  remainingSec: number | null;
}

/** paused() is `block.timestamp < pausedUntil`: a pause ends by itself at pausedUntil. */
export function pauseInfo(pausedUntil: bigint, chainNowSec: bigint): PauseInfo {
  if (chainNowSec >= pausedUntil) return { paused: false, until: null, remainingSec: null };
  return { paused: true, until: Number(pausedUntil), remainingSec: Number(pausedUntil - chainNowSec) };
}

export interface BucketInfo {
  /** bucket capacity: half the rolling 24 h limit (docs/bridge-design-notes.md, B2) */
  capacity: bigint;
  available: bigint;
  /** sats added back per hour */
  refillPerHour: bigint;
  /** seconds until the bucket is full again */
  secondsToFull: number;
  /** 0…1 */
  fill: number;
}

export function bucketInfo(params: Pick<BridgeParams, "mintLimitPer24hSats">, available: bigint, rateWindowSec: bigint): BucketInfo {
  const capacity = params.mintLimitPer24hSats / 2n;
  const refillPerHour = rateWindowSec > 0n ? (capacity * 3600n) / rateWindowSec : 0n;
  const missing = capacity > available ? capacity - available : 0n;
  const secondsToFull = capacity > 0n && rateWindowSec > 0n ? Number((missing * rateWindowSec + capacity - 1n) / capacity) : 0;
  const fill = capacity > 0n ? Number((available * 10_000n) / capacity) / 10_000 : 0;
  return { capacity, available, refillPerHour, secondsToFull, fill };
}

export type Confirmations =
  | { status: "unknown-block" }
  | { status: "not-in-best-chain"; height: number }
  | { status: "confirming"; height: number; confirmations: number; needed: number }
  | { status: "confirmed"; height: number; confirmations: number; needed: number };

/** Confirmations of a Bitcoin block as the relay sees it: bestHeight − height + 1 on the best chain. */
export function confirmationState(p: { known: boolean; inBestChain: boolean; height: bigint; bestHeight: bigint; minConf: number }): Confirmations {
  if (!p.known) return { status: "unknown-block" };
  const height = Number(p.height);
  if (!p.inBestChain) return { status: "not-in-best-chain", height };
  const confirmations = Number(p.bestHeight - p.height + 1n);
  return confirmations >= p.minConf
    ? { status: "confirmed", height, confirmations, needed: p.minConf }
    : { status: "confirming", height, confirmations, needed: p.minConf };
}

/** A Pending withdrawal older than payoutSlaSec is overdue (SableBridge.isOverdue). */
export function isOverdue(w: { state: string; requestedAt: bigint }, payoutSlaSec: number, chainNowSec: bigint): boolean {
  return w.state === "pending" && chainNowSec > w.requestedAt + BigInt(payoutSlaSec);
}

/** Seconds left before a Pending withdrawal becomes overdue (0 when it already is). */
export function secondsUntilOverdue(requestedAt: bigint, payoutSlaSec: number, chainNowSec: bigint): number {
  const deadline = requestedAt + BigInt(payoutSlaSec);
  return chainNowSec >= deadline ? 0 : Number(deadline - chainNowSec);
}

export type QueuePosition = { status: "exact"; ahead: number } | { status: "at-least"; ahead: number };

/**
 * Payout queue position: Pending withdrawals with a lower id than `id`. `earlier` holds the states of the
 * ids scanned from the contract's cursor upward (ids below the cursor are all Paid). When the scan stopped
 * before reaching `id`, the count is a lower bound.
 */
export function queuePosition(id: bigint, earlier: { id: bigint; state: string }[], scanComplete: boolean): QueuePosition {
  const ahead = earlier.filter((w) => w.id < id && w.state === "pending").length;
  return scanComplete ? { status: "exact", ahead } : { status: "at-least", ahead };
}

/** Coverage ratio attested / owed in basis points; null when nothing is owed. */
export function coverageBps(attested: bigint, owed: bigint): bigint | null {
  if (owed === 0n) return null;
  return (attested * 10_000n) / owed;
}

/** Bitcoin hashes are stored on-chain in internal byte order; explorers print them reversed. */
export function displayHash(internal: string): string {
  const h = internal.toLowerCase().replace(/^0x/, "");
  return (h.match(/../g) ?? []).reverse().join("");
}

/** The reverse of displayHash: a display-order hash (from an explorer) as the bytes32 the relay stores. */
export function internalHash(display: string): `0x${string}` | null {
  const h = display.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/.test(h)) return null;
  return `0x${(h.match(/../g) ?? []).reverse().join("")}`;
}
