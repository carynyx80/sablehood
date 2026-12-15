// SableOracle market status and reason bits (packages/contracts/src/perps/SableOracle.sol REASON_*).

export const MARKET_STATUS = ["open", "closeOnly", "frozen"] as const;
export type MarketStatus = (typeof MARKET_STATUS)[number];

/** Bit order matches SableOracle: REASON_CONFIG_CLOSE_ONLY = 1 << 0 ... REASON_NO_PRICE = 1 << 12. */
export const REASON_KEYS = [
  "configCloseOnly",
  "stale",
  "invalid",
  "divergence",
  "secondaryUnavailable",
  "marketClosed",
  "sequencerDown",
  "sequencerGrace",
  "circuitBreaker",
  "gapPending",
  "corporateAction",
  "frozenStale",
  "noPrice",
] as const;
export type ReasonKey = (typeof REASON_KEYS)[number];

export function statusOf(code: number): MarketStatus {
  const s = MARKET_STATUS[code];
  if (!s) throw new RangeError(`unknown market status ${code}`);
  return s;
}

/** Reason bitmask → keys, lowest bit first. Unknown high bits are reported as "unknown". */
export function reasonKeys(mask: bigint): (ReasonKey | "unknown")[] {
  const out: (ReasonKey | "unknown")[] = [];
  REASON_KEYS.forEach((k, i) => {
    if (mask & (1n << BigInt(i))) out.push(k);
  });
  if (mask >> BigInt(REASON_KEYS.length) !== 0n) out.push("unknown");
  return out;
}

/** CancelReason (SablePerpsCalc), uint8 on the wire. */
export const CANCEL_REASONS = [
  "none",
  "byOwner",
  "expired",
  "priceOutsideAcceptable",
  "marketNotOpen",
  "marketFrozen",
  "noPosition",
  "belowMinSize",
  "oiCapExceeded",
  "blockNotionalCapExceeded",
  "leverageExceeded",
  "utilisationExceeded",
  "insufficientCollateral",
  "liquidatable",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export function cancelReason(code: number): CancelReason | "unknown" {
  return CANCEL_REASONS[code] ?? "unknown";
}

/** What the oracle status allows (docs/perps-integration.md section 3, P9). */
export function allowed(status: MarketStatus) {
  return {
    open: status === "open",
    decrease: status !== "frozen",
    collateralTopUp: status !== "frozen",
  };
}
