// @sablehood/perps-math — exact bigint port of the perps math.
// Normative spec: packages/perps-ref/SPEC.md. Locked by kat/perps.json (Python, TS and Solidity agree to
// the last integer). Rounding is always against the trader (towards the pool) unless SPEC says otherwise.

export const WAD = 10n ** 18n;
export const E36 = 10n ** 36n;
export const E44 = 10n ** 44n;
export const SATS_PER_BTC = 10n ** 8n;
export const INV_INDEX_SCALE = 10n ** 26n;
export const BPS = 10_000n;
export const MAX_UINT256 = (1n << 256n) - 1n;

export const FEE_SPLIT_LP_BPS = 6_000n;
export const FEE_SPLIT_INSURANCE_BPS = 1_000n;
export const FEE_SPLIT_PROTOCOL_BPS = 3_000n;

// ---------------------------------------------------------------------------
// Rounding primitives (SPEC 2)
// ---------------------------------------------------------------------------

function assertPositive(x: bigint, what: string): void {
  if (x <= 0n) throw new RangeError(`${what} must be > 0`);
}

/** Division rounded towards negative infinity. */
export function floorDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new RangeError("division by zero");
  if (b < 0n) {
    a = -a;
    b = -b;
  }
  const q = a / b;
  return a < 0n && q * b !== a ? q - 1n : q;
}

/** Division rounded towards positive infinity. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  return -floorDiv(-a, b);
}

/** Division rounded towards zero. */
export function truncDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new RangeError("division by zero");
  return a / b;
}

const abs = (x: bigint): bigint => (x < 0n ? -x : x);
const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const max = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const sign = (isLong: boolean): bigint => (isLong ? 1n : -1n);

// ---------------------------------------------------------------------------
// PnL and notional (SPEC 4)
// ---------------------------------------------------------------------------

/** sign * size * (exit - entry) / 1e36, floor. */
export function linearPnl(isLong: boolean, size: bigint, entry: bigint, exit: bigint): bigint {
  return floorDiv(sign(isLong) * size * (exit - entry), E36);
}

/** sign * size * 1e8 * (exit - entry) / (entry * exit), floor. */
export function inversePnl(isLong: boolean, size: bigint, entry: bigint, exit: bigint): bigint {
  assertPositive(entry, "entry");
  assertPositive(exit, "exit");
  return floorDiv(sign(isLong) * size * SATS_PER_BTC * (exit - entry), entry * exit);
}

export function pnl(inverse: boolean, isLong: boolean, size: bigint, entry: bigint, exit: bigint): bigint {
  return inverse ? inversePnl(isLong, size, entry, exit) : linearPnl(isLong, size, entry, exit);
}

/** size * price / 1e36, ceil. */
export function linearNotional(size: bigint, price: bigint): bigint {
  return ceilDiv(size * price, E36);
}

/** size * 1e8 / price, ceil. */
export function inverseNotional(size: bigint, price: bigint): bigint {
  assertPositive(price, "price");
  return ceilDiv(size * SATS_PER_BTC, price);
}

export function notional(inverse: boolean, size: bigint, price: bigint): bigint {
  return inverse ? inverseNotional(size, price) : linearNotional(size, price);
}

// ---------------------------------------------------------------------------
// Fees (SPEC 5)
// ---------------------------------------------------------------------------

export function tradeFee(notionalSats: bigint, feeBps: bigint): bigint {
  return ceilDiv(notionalSats * feeBps, BPS);
}

export interface SkewFee {
  fee: bigint;
  baseFee: bigint;
  skewCharge: bigint;
  skewDiscount: bigint;
}

export function skewFee(
  notionalSats: bigint,
  feeBps: bigint,
  capBps: bigint,
  skewBefore: bigint,
  skewAfter: bigint,
  skewScale: bigint,
): SkewFee {
  assertPositive(skewScale, "skewScale");
  const baseFee = tradeFee(notionalSats, feeBps);
  const a0 = abs(skewBefore);
  const a1 = abs(skewAfter);
  const den = skewScale * BPS;
  let skewCharge = 0n;
  let skewDiscount = 0n;
  if (a1 > a0) skewCharge = ceilDiv(notionalSats * capBps * min(a1, skewScale), den);
  else if (a1 < a0) skewDiscount = floorDiv(notionalSats * capBps * min(a0, skewScale), den);
  return { fee: max(0n, baseFee + skewCharge - skewDiscount), baseFee, skewCharge, skewDiscount };
}

export interface FeeSplit {
  lp: bigint;
  insurance: bigint;
  protocol: bigint;
}

export function feeSplit(fee: bigint): FeeSplit {
  const protocol = floorDiv(fee * FEE_SPLIT_PROTOCOL_BPS, BPS);
  const insurance = floorDiv(fee * FEE_SPLIT_INSURANCE_BPS, BPS);
  return { lp: fee - protocol - insurance, insurance, protocol };
}

// ---------------------------------------------------------------------------
// Funding and borrow (SPEC 6, 7)
// ---------------------------------------------------------------------------

export function fundingRate(k: bigint, maxRate: bigint, skew: bigint, skewScale: bigint): bigint {
  assertPositive(skewScale, "skewScale");
  const r = truncDiv(k * skew, skewScale);
  return max(-maxRate, min(maxRate, r));
}

export function fundingIndexDelta(inverse: boolean, rate: bigint, dt: bigint, price: bigint): bigint {
  assertPositive(price, "price");
  return inverse ? truncDiv(rate * dt * INV_INDEX_SCALE, price) : truncDiv(rate * dt * price, WAD);
}

/** Positive = trader pays. ceil. */
export function fundingOwed(isLong: boolean, size: bigint, deltaIndex: bigint): bigint {
  return ceilDiv(sign(isLong) * size * deltaIndex, E36);
}

export interface FundingAccrual {
  rate: bigint;
  indexDelta: bigint;
  owed: bigint;
}

export function fundingAccrual(
  inverse: boolean,
  k: bigint,
  maxRate: bigint,
  skew: bigint,
  skewScale: bigint,
  dt: bigint,
  price: bigint,
  isLong: boolean,
  size: bigint,
): FundingAccrual {
  const rate = fundingRate(k, maxRate, skew, skewScale);
  const indexDelta = fundingIndexDelta(inverse, rate, dt, price);
  return { rate, indexDelta, owed: fundingOwed(isLong, size, indexDelta) };
}

export function borrowRate(rateAtFullUtil: bigint, reserved: bigint, assets: bigint): bigint {
  if (reserved === 0n) return 0n;
  if (reserved >= assets) return rateAtFullUtil;
  return ceilDiv(rateAtFullUtil * reserved, assets);
}

export function borrowIndexDelta(inverse: boolean, rate: bigint, dt: bigint, price: bigint): bigint {
  assertPositive(price, "price");
  return inverse ? ceilDiv(rate * dt * INV_INDEX_SCALE, price) : ceilDiv(rate * dt * price, WAD);
}

export function borrowOwed(size: bigint, deltaIndex: bigint): bigint {
  return ceilDiv(size * deltaIndex, E36);
}

// ---------------------------------------------------------------------------
// Equity, maintenance, liquidation (SPEC 8, 9)
// ---------------------------------------------------------------------------

export function equity(collateral: bigint, pnl_: bigint, funding: bigint, borrow: bigint, closeFee: bigint): bigint {
  return collateral + pnl_ - funding - borrow - closeFee;
}

export function maintenanceMargin(notionalSats: bigint, mmrBps: bigint): bigint {
  return ceilDiv(notionalSats * mmrBps, BPS);
}

export function isLiquidatable(equity_: bigint, notionalSats: bigint, mmrBps: bigint): boolean {
  return equity_ < maintenanceMargin(notionalSats, mmrBps);
}

export function liquidationFee(notionalSats: bigint, liqFeeBps: bigint): bigint {
  return floorDiv(notionalSats * liqFeeBps, BPS);
}

export interface LiquidationSplit {
  available: bigint;
  feePaid: bigint;
  liquidatorReward: bigint;
  toPool: bigint;
  badDebt: bigint;
}

export function liquidationSplit(
  collateral: bigint,
  pnl_: bigint,
  funding: bigint,
  borrow: bigint,
  closeFee: bigint,
  notionalSats: bigint,
  liqFeeBps: bigint,
): LiquidationSplit {
  const available = collateral + pnl_ - funding - borrow;
  const pos = max(available, 0n);
  const feePaid = min(closeFee, pos);
  const after = pos - feePaid;
  const liquidatorReward = min(liquidationFee(notionalSats, liqFeeBps), after);
  return { available, feePaid, liquidatorReward, toPool: after - liquidatorReward, badDebt: max(-available, 0n) };
}

export interface PositionHealth {
  pnl: bigint;
  notional: bigint;
  closeFee: bigint;
  equity: bigint;
  maintenance: bigint;
  liquidatable: boolean;
}

export function positionHealth(
  inverse: boolean,
  isLong: boolean,
  size: bigint,
  entry: bigint,
  mark: bigint,
  collateral: bigint,
  funding: bigint,
  borrow: bigint,
  feeBps: bigint,
  mmrBps: bigint,
): PositionHealth {
  const p = pnl(inverse, isLong, size, entry, mark);
  const n = notional(inverse, size, mark);
  const closeFee = tradeFee(n, feeBps);
  const eq = equity(collateral, p, funding, borrow, closeFee);
  const mm = maintenanceMargin(n, mmrBps);
  return { pnl: p, notional: n, closeFee, equity: eq, maintenance: mm, liquidatable: eq < mm };
}

/**
 * Closed-form liquidation price (SPEC 9.3).
 * Long: liquidatable iff price <= result (0 = never, MAX_UINT256 = always).
 * Short: liquidatable iff price >= result (MAX_UINT256 = never, 0 = always).
 */
export function liquidationPrice(
  inverse: boolean,
  isLong: boolean,
  size: bigint,
  entry: bigint,
  netCollateral: bigint,
  feeBps: bigint,
  mmrBps: bigint,
): bigint {
  const m = feeBps + mmrBps;
  if (m >= BPS) throw new RangeError("feeBps + mmrBps must be < 10_000");
  assertPositive(size, "size");
  assertPositive(entry, "entry");
  if (!inverse) {
    if (isLong) {
      const num = size * entry * BPS - netCollateral * E36 * BPS;
      return num <= 0n ? 0n : ceilDiv(num, size * (BPS - m));
    }
    const num = size * entry * BPS + netCollateral * E36 * BPS;
    return num <= 0n ? 0n : floorDiv(num, size * (BPS + m));
  }
  const s = size * SATS_PER_BTC;
  if (isLong) {
    const x = netCollateral * entry + s;
    return x <= 0n ? MAX_UINT256 : ceilDiv(s * (BPS + m) * entry, BPS * x);
  }
  const y = s - netCollateral * entry;
  return y <= 0n ? MAX_UINT256 : floorDiv(s * (BPS - m) * entry, BPS * y);
}

// ---------------------------------------------------------------------------
// Reserve, caps, limits (SPEC 10)
// ---------------------------------------------------------------------------

export function maxPayoutReserve(collateral: bigint, maxProfitMultiple: bigint): bigint {
  return collateral * maxProfitMultiple;
}

export function cappedPnl(pnl_: bigint, reserve: bigint): bigint {
  return min(pnl_, reserve);
}

export function withinLeverage(notionalSats: bigint, collateral: bigint, maxLeverageX: bigint): boolean {
  return notionalSats <= collateral * maxLeverageX;
}

export function withinUtilisation(reservedAfter: bigint, assets: bigint, maxUtilBps: bigint): boolean {
  return reservedAfter * BPS <= assets * maxUtilBps;
}

// ---------------------------------------------------------------------------
// Pool NAV aggregates (SPEC 11)
// ---------------------------------------------------------------------------

export function linearEntryAcc(size: bigint, entry: bigint): bigint {
  return size * entry;
}

export function inverseEntryAcc(isLong: boolean, size: bigint, entry: bigint): bigint {
  assertPositive(entry, "entry");
  return isLong ? ceilDiv(size * E44, entry) : floorDiv(size * E44, entry);
}

export function entryAcc(inverse: boolean, isLong: boolean, size: bigint, entry: bigint): bigint {
  return inverse ? inverseEntryAcc(isLong, size, entry) : linearEntryAcc(size, entry);
}

export function sidePnl(inverse: boolean, isLong: boolean, totalSize: bigint, acc: bigint, price: bigint): bigint {
  assertPositive(price, "price");
  if (!inverse) {
    const cur = totalSize * price;
    return ceilDiv(isLong ? cur - acc : acc - cur, E36);
  }
  if (isLong) return ceilDiv(acc - floorDiv(totalSize * E44, price), E36);
  return ceilDiv(ceilDiv(totalSize * E44, price) - acc, E36);
}

export function cappedSidePnl(pnl_: bigint, collateral: bigint, reserve: bigint): bigint {
  return max(-collateral, min(reserve, pnl_));
}

export function poolNav(assets: bigint, cappedSidePnls: readonly bigint[]): bigint {
  const total = cappedSidePnls.reduce((a, b) => a + b, 0n);
  return max(0n, assets - total);
}
