// Order ticket previews. Every formula comes from @sablehood/perps-math (KAT-locked to the contracts);
// nothing here re-implements a fee, pnl or liquidation rule.
import {
  BPS,
  E36,
  SATS_PER_BTC,
  liquidationPrice,
  maxPayoutReserve,
  notional,
  positionHealth,
  skewFee,
  withinLeverage,
  withinUtilisation,
} from "@sablehood/perps-math";
import type { MarketSnapshot, TradeGlobals } from "./reads";

export interface OpenInput {
  isLong: boolean;
  /** Sats escrowed for the position (before the open fee is taken from it). */
  collateral: bigint;
  /** Size in market units (SPEC 1): USD × 1e18 (inverse) or token units × 1e18 (linear). */
  size: bigint;
}

export type OpenCheck =
  | "noPrice"
  | "belowMinSize"
  | "oiCap"
  | "blockNotionalCap"
  | "insufficientCollateral"
  | "leverage"
  | "liquidatable"
  | "utilisation";

export interface OpenPreview {
  price: bigint;
  notional: bigint;
  fee: { fee: bigint; baseFee: bigint; skewCharge: bigint; skewDiscount: bigint };
  collateralAfter: bigint;
  /** Sats reserved in the pool: the most this position can ever pay out. */
  maxPayout: bigint;
  /** Long: liquidatable at or below. Short: at or above. 0 / MAX_UINT256 sentinels per SPEC 9.3. */
  liquidationPrice: bigint;
  /** notional / collateralAfter × 100 (two decimals as an integer), null when collateral is used up. */
  leverageX100: bigint | null;
  checks: OpenCheck[];
}

/** Notional (sats) → size at `price`. Inverse: size = n × price / 1e8. Linear: size = n × 1e36 / price. */
export function sizeForNotional(inverse: boolean, notionalSats: bigint, price: bigint): bigint {
  if (price <= 0n || notionalSats <= 0n) return 0n;
  return inverse ? (notionalSats * price) / SATS_PER_BTC : (notionalSats * E36) / price;
}

/**
 * Largest size whose notional stays within `leverageX` × (collateral − open fee), searched with the exact
 * fee from perps-math so the order is not cancelled for leverage at the current price.
 */
export function sizeForLeverage(m: MarketSnapshot, g: TradeGlobals, isLong: boolean, collateral: bigint, leverageX: bigint): bigint {
  const price = m.price.price;
  if (price === 0n || collateral <= 0n || leverageX <= 0n) return 0n;
  let n = collateral * leverageX;
  for (let i = 0; i < 8 && n > 0n; i++) {
    const size = sizeForNotional(m.inverse, n, price);
    if (size === 0n) return 0n;
    const fee = feeFor(m, g, isLong, size).fee;
    const after = collateral - fee;
    if (after <= 0n) return 0n;
    const exact = notional(m.inverse, size, price);
    if (withinLeverage(exact, after, leverageX)) return size;
    n = after * leverageX;
  }
  return 0n;
}

function feeFor(m: MarketSnapshot, g: TradeGlobals, isLong: boolean, size: bigint) {
  const n = notional(m.inverse, size, m.price.price);
  return skewFee(n, m.params.feeBps, g.skewFeeCapBps, m.skew, m.skew + (isLong ? size : -size), m.params.skewScale);
}

/** Preview of a new position (no existing position in this market). */
export function previewOpen(m: MarketSnapshot, g: TradeGlobals, x: OpenInput, blockUsed = 0n): OpenPreview | null {
  const price = m.price.price;
  if (price === 0n || x.size <= 0n) return null;
  const checks: OpenCheck[] = [];
  const n = notional(m.inverse, x.size, price);
  const fee = feeFor(m, g, x.isLong, x.size);
  const after = x.collateral - fee.fee;
  if (x.size < m.params.minSize) checks.push("belowMinSize");
  let cap = x.isLong ? m.params.oiCapLong : m.params.oiCapShort;
  if (m.price.singleSource) cap /= 2n;
  if ((x.isLong ? m.longOI : m.shortOI) + x.size > cap) checks.push("oiCap");
  if (blockUsed + n > m.params.perBlockNotionalCapSats) checks.push("blockNotionalCap");
  let liq = 0n;
  let reserve = 0n;
  if (after <= 0n) {
    checks.push("insufficientCollateral");
  } else {
    if (!withinLeverage(n, after, m.params.maxLeverageX)) checks.push("leverage");
    const h = positionHealth(m.inverse, x.isLong, x.size, price, price, after, 0n, 0n, m.params.feeBps, m.params.mmrBps);
    if (h.liquidatable) checks.push("liquidatable");
    reserve = maxPayoutReserve(after, g.maxProfitMultiple);
    if (!withinUtilisation(g.poolReserved + reserve, g.poolAssets, g.maxUtilisationBps)) checks.push("utilisation");
    liq = liquidationPrice(m.inverse, x.isLong, x.size, price, after, m.params.feeBps, m.params.mmrBps);
  }
  return {
    price,
    notional: n,
    fee,
    collateralAfter: after > 0n ? after : 0n,
    maxPayout: reserve,
    liquidationPrice: liq,
    leverageX100: after > 0n ? (n * 100n) / after : null,
    checks,
  };
}

/**
 * Acceptable price from the current price and a tolerance in bps. Increase long / decrease short: maximum
 * (price moves up against the trader); increase short / decrease long: minimum.
 */
export function acceptablePrice(price: bigint, isLong: boolean, increase: boolean, toleranceBps: bigint): bigint {
  const upward = isLong === increase;
  return upward ? (price * (BPS + toleranceBps)) / BPS : (price * (BPS - toleranceBps)) / BPS;
}

/** Distance from mark to liquidation price in bps of the mark (0 when at or past it). */
export function liquidationDistanceBps(isLong: boolean, mark: bigint, liq: bigint): number | null {
  if (mark <= 0n) return null;
  const MAX = (1n << 256n) - 1n;
  if (isLong ? liq === 0n : liq === MAX) return null; // never liquidatable at any price
  const d = isLong ? mark - liq : liq - mark;
  if (d <= 0n) return 0;
  return Number((d * BPS) / mark);
}
