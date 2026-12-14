// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @title PerpsMath
/// @notice Exact integer perps math. Normative spec: packages/perps-ref/SPEC.md; locked by kat/perps.json
///         (Python reference, the TypeScript perps-math package and this library agree to the last integer).
/// @dev Rounding is always against the trader (towards the pool) unless stated otherwise. Every division
///      names its direction. "Floor"/"Ceil"/"Trunc" below refer to the SIGNED result (towards -inf / +inf /
///      zero); `_divS` / `_mulDivS` translate that into the right OpenZeppelin `Math.Rounding` on the magnitude.
///      Input domain (SPEC 1): sizes, prices, collateral < 2^96; out-of-domain inputs revert (checked math).
library PerpsMath {
    using SafeCast for uint256;

    uint256 internal constant WAD = 1e18;
    uint256 internal constant E36 = 1e36;
    uint256 internal constant E44 = 1e44;
    uint256 internal constant SATS_PER_BTC = 1e8;
    uint256 internal constant INV_INDEX_SCALE = 1e26;
    uint256 internal constant BPS = 10_000;

    uint256 internal constant FEE_SPLIT_LP_BPS = 6_000;
    uint256 internal constant FEE_SPLIT_INSURANCE_BPS = 1_000;
    uint256 internal constant FEE_SPLIT_PROTOCOL_BPS = 3_000;

    error PerpsMathZeroPrice();
    error PerpsMathZeroSize();
    error PerpsMathZeroSkewScale();
    error PerpsMathMarginTooHigh();

    enum Dir {
        Floor,
        Ceil,
        Trunc
    }

    struct SkewFee {
        uint256 fee;
        uint256 baseFee;
        uint256 skewCharge;
        uint256 skewDiscount;
    }

    struct LiquidationSplit {
        int256 available;
        uint256 feePaid;
        uint256 liquidatorReward;
        uint256 toPool;
        uint256 badDebt;
    }

    struct PositionHealth {
        int256 pnl;
        uint256 notional;
        uint256 closeFee;
        int256 equity;
        uint256 maintenance;
        bool liquidatable;
    }

    // -----------------------------------------------------------------------------------------------
    // Signed rounding helpers
    // -----------------------------------------------------------------------------------------------

    /// @dev Magnitude rounding for a signed result. Positive: Floor->Floor, Ceil->Ceil, Trunc->Floor.
    ///      Negative: Floor (towards -inf) -> magnitude Ceil, Ceil (towards +inf) -> magnitude Floor,
    ///      Trunc -> magnitude Floor.
    function _magRounding(bool negative, Dir dir) private pure returns (Math.Rounding) {
        if (dir == Dir.Trunc) return Math.Rounding.Floor;
        if (negative) return dir == Dir.Floor ? Math.Rounding.Ceil : Math.Rounding.Floor;
        return dir == Dir.Floor ? Math.Rounding.Floor : Math.Rounding.Ceil;
    }

    /// @dev (negative ? -1 : 1) * a * b / d with 512-bit intermediate, rounded per `dir` on the signed value.
    function _mulDivS(uint256 a, uint256 b, uint256 d, bool negative, Dir dir) private pure returns (int256) {
        uint256 mag = Math.mulDiv(a, b, d, _magRounding(negative, dir));
        int256 v = mag.toInt256();
        return negative ? -v : v;
    }

    /// @dev num / den (den > 0) rounded per `dir` on the signed value.
    function _divS(int256 num, uint256 den, Dir dir) private pure returns (int256) {
        bool negative = num < 0;
        uint256 mag = _abs(num);
        uint256 q = _magRounding(negative, dir) == Math.Rounding.Ceil ? Math.ceilDiv(mag, den) : mag / den;
        int256 v = q.toInt256();
        return negative ? -v : v;
    }

    function _abs(int256 x) private pure returns (uint256) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return x >= 0 ? uint256(x) : uint256(-x); // sign checked; -type(int256).min reverts (checked math)
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    // -----------------------------------------------------------------------------------------------
    // PnL and notional (SPEC 4)
    // -----------------------------------------------------------------------------------------------

    /// @notice sign * size * (exit - entry) / 1e36. Rounding: Floor (gains down, losses up).
    function linearPnl(bool isLong, uint256 size, uint256 entry, uint256 exit) internal pure returns (int256) {
        if (exit == entry) return 0;
        uint256 diff = exit > entry ? exit - entry : entry - exit;
        bool negative = isLong ? exit < entry : exit > entry;
        return _mulDivS(size, diff, E36, negative, Dir.Floor);
    }

    /// @notice sign * size * 1e8 * (exit - entry) / (entry * exit), 512-bit mulDiv. Rounding: Floor.
    function inversePnl(bool isLong, uint256 size, uint256 entry, uint256 exit) internal pure returns (int256) {
        if (entry == 0 || exit == 0) revert PerpsMathZeroPrice();
        if (exit == entry) return 0;
        uint256 diff = exit > entry ? exit - entry : entry - exit;
        bool negative = isLong ? exit < entry : exit > entry;
        return _mulDivS(size, SATS_PER_BTC * diff, entry * exit, negative, Dir.Floor);
    }

    function pnl(bool inverse, bool isLong, uint256 size, uint256 entry, uint256 exit) internal pure returns (int256) {
        return inverse ? inversePnl(isLong, size, entry, exit) : linearPnl(isLong, size, entry, exit);
    }

    /// @notice size * price / 1e36 sats. Rounding: Ceil (notional only ever increases trader obligations).
    function linearNotional(uint256 size, uint256 price) internal pure returns (uint256) {
        return Math.mulDiv(size, price, E36, Math.Rounding.Ceil);
    }

    /// @notice size * 1e8 / price sats. Rounding: Ceil.
    function inverseNotional(uint256 size, uint256 price) internal pure returns (uint256) {
        if (price == 0) revert PerpsMathZeroPrice();
        return Math.mulDiv(size, SATS_PER_BTC, price, Math.Rounding.Ceil);
    }

    function notional(bool inverse, uint256 size, uint256 price) internal pure returns (uint256) {
        return inverse ? inverseNotional(size, price) : linearNotional(size, price);
    }

    // -----------------------------------------------------------------------------------------------
    // Fees (SPEC 5)
    // -----------------------------------------------------------------------------------------------

    /// @notice notional * feeBps / 10,000. Rounding: Ceil (fee paid by the trader).
    function tradeFee(uint256 notionalSats, uint256 feeBps) internal pure returns (uint256) {
        return Math.mulDiv(notionalSats, feeBps, BPS, Math.Rounding.Ceil);
    }

    /// @notice Base fee plus skew charge (Ceil) when |skew| grows, minus skew discount (Floor) when it shrinks.
    ///         The total never goes below zero.
    function skewFee(
        uint256 notionalSats,
        uint256 feeBps,
        uint256 capBps,
        int256 skewBefore,
        int256 skewAfter,
        uint256 skewScale
    ) internal pure returns (SkewFee memory r) {
        if (skewScale == 0) revert PerpsMathZeroSkewScale();
        r.baseFee = tradeFee(notionalSats, feeBps);
        uint256 a0 = _abs(skewBefore);
        uint256 a1 = _abs(skewAfter);
        if (a1 > a0) {
            // Ceil: the charge is paid by the trader.
            r.skewCharge = Math.mulDiv(notionalSats * capBps, _min(a1, skewScale), skewScale * BPS, Math.Rounding.Ceil);
        } else if (a1 < a0) {
            // Floor: the discount is received by the trader.
            r.skewDiscount =
                Math.mulDiv(notionalSats * capBps, _min(a0, skewScale), skewScale * BPS, Math.Rounding.Floor);
        }
        uint256 gross = r.baseFee + r.skewCharge;
        r.fee = gross > r.skewDiscount ? gross - r.skewDiscount : 0;
    }

    /// @notice Splits a fee into LP / insurance / protocol shares. Protocol and insurance round down (Floor);
    ///         dust stays with LPs (towards the pool).
    function feeSplit(uint256 fee) internal pure returns (uint256 lp, uint256 insurance, uint256 protocol) {
        protocol = fee * FEE_SPLIT_PROTOCOL_BPS / BPS; // Floor
        insurance = fee * FEE_SPLIT_INSURANCE_BPS / BPS; // Floor
        lp = fee - protocol - insurance;
    }

    // -----------------------------------------------------------------------------------------------
    // Funding (SPEC 6)
    // -----------------------------------------------------------------------------------------------

    /// @notice clamp(k * skew / skewScale, -maxRate, maxRate); 1e18 = 100% of notional per second.
    ///         Rounding: Trunc (symmetric; the rate is not itself a transfer).
    function fundingRate(uint256 k, uint256 maxRate, int256 skew, uint256 skewScale) internal pure returns (int256) {
        if (skewScale == 0) revert PerpsMathZeroSkewScale();
        // Solidity signed division truncates towards zero.
        int256 r = (k.toInt256() * skew) / skewScale.toInt256();
        int256 mr = maxRate.toInt256();
        if (r > mr) return mr;
        if (r < -mr) return -mr;
        return r;
    }

    /// @notice Funding index delta (sats * 1e18 per 1e18 size units). Linear: rate*dt*price/1e18;
    ///         inverse: rate*dt*1e26/price. Rounding: Trunc (the same index applies to payers and receivers;
    ///         the per-position step below rounds against the trader).
    function fundingIndexDelta(bool inverse, int256 rate, uint256 dt, uint256 price) internal pure returns (int256) {
        if (price == 0) revert PerpsMathZeroPrice();
        if (rate == 0 || dt == 0) return 0;
        uint256 rdt = _abs(rate) * dt;
        bool negative = rate < 0;
        return inverse
            ? _mulDivS(rdt, INV_INDEX_SCALE, price, negative, Dir.Trunc)
            : _mulDivS(rdt, price, WAD, negative, Dir.Trunc);
    }

    /// @notice Signed funding owed by a position (positive = trader pays): sign * size * dF / 1e36.
    ///         Rounding: Ceil (payers pay up, receivers receive down; dust to the pool).
    function fundingOwed(bool isLong, uint256 size, int256 deltaIndex) internal pure returns (int256) {
        if (deltaIndex == 0) return 0;
        bool negative = isLong ? deltaIndex < 0 : deltaIndex > 0;
        return _mulDivS(size, _abs(deltaIndex), E36, negative, Dir.Ceil);
    }

    function fundingAccrual(
        bool inverse,
        uint256 k,
        uint256 maxRate,
        int256 skew,
        uint256 skewScale,
        uint256 dt,
        uint256 price,
        bool isLong,
        uint256 size
    ) internal pure returns (int256 rate, int256 indexDelta, int256 owed) {
        rate = fundingRate(k, maxRate, skew, skewScale);
        indexDelta = fundingIndexDelta(inverse, rate, dt, price);
        owed = fundingOwed(isLong, size, indexDelta);
    }

    // -----------------------------------------------------------------------------------------------
    // Borrow (SPEC 7)
    // -----------------------------------------------------------------------------------------------

    /// @notice rateAtFullUtil * min(reserved, assets) / assets. Rounding: Ceil (paid by traders).
    function borrowRate(uint256 rateAtFullUtil, uint256 reserved, uint256 assets) internal pure returns (uint256) {
        if (reserved == 0) return 0;
        if (reserved >= assets) return rateAtFullUtil;
        return Math.mulDiv(rateAtFullUtil, reserved, assets, Math.Rounding.Ceil);
    }

    /// @notice Borrow index delta, same units as the funding index. Rounding: Ceil.
    function borrowIndexDelta(bool inverse, uint256 rate, uint256 dt, uint256 price) internal pure returns (uint256) {
        if (price == 0) revert PerpsMathZeroPrice();
        return inverse
            ? Math.mulDiv(rate * dt, INV_INDEX_SCALE, price, Math.Rounding.Ceil)
            : Math.mulDiv(rate * dt, price, WAD, Math.Rounding.Ceil);
    }

    /// @notice size * dB / 1e36. Rounding: Ceil.
    function borrowOwed(uint256 size, uint256 deltaIndex) internal pure returns (uint256) {
        return Math.mulDiv(size, deltaIndex, E36, Math.Rounding.Ceil);
    }

    // -----------------------------------------------------------------------------------------------
    // Equity, maintenance, liquidation (SPEC 8, 9)
    // -----------------------------------------------------------------------------------------------

    /// @notice collateral + pnl - fundingOwed - borrowOwed - closeFee (exact, signed).
    function equity(uint256 collateral, int256 pnl_, int256 funding, uint256 borrow, uint256 closeFee)
        internal
        pure
        returns (int256)
    {
        return collateral.toInt256() + pnl_ - funding - borrow.toInt256() - closeFee.toInt256();
    }

    /// @notice notional * mmrBps / 10,000. Rounding: Ceil (larger requirement).
    function maintenanceMargin(uint256 notionalSats, uint256 mmrBps) internal pure returns (uint256) {
        return Math.mulDiv(notionalSats, mmrBps, BPS, Math.Rounding.Ceil);
    }

    function isLiquidatable(int256 equity_, uint256 notionalSats, uint256 mmrBps) internal pure returns (bool) {
        return equity_ < maintenanceMargin(notionalSats, mmrBps).toInt256();
    }

    /// @notice Liquidator fee cap: notional * liqFeeBps / 10,000. Rounding: Floor (the remainder goes to the pool).
    function liquidationFee(uint256 notionalSats, uint256 liqFeeBps) internal pure returns (uint256) {
        return notionalSats * liqFeeBps / BPS;
    }

    /// @notice Splits what is left of a liquidated position (SPEC 9.1).
    function liquidationSplit(
        uint256 collateral,
        int256 pnl_,
        int256 funding,
        uint256 borrow,
        uint256 closeFee,
        uint256 notionalSats,
        uint256 liqFeeBps
    ) internal pure returns (LiquidationSplit memory r) {
        r.available = collateral.toInt256() + pnl_ - funding - borrow.toInt256();
        uint256 pos = r.available > 0 ? uint256(r.available) : 0;
        r.feePaid = _min(closeFee, pos);
        uint256 afterFee = pos - r.feePaid;
        r.liquidatorReward = _min(liquidationFee(notionalSats, liqFeeBps), afterFee);
        r.toPool = afterFee - r.liquidatorReward;
        r.badDebt = r.available < 0 ? uint256(-r.available) : 0;
    }

    function positionHealth(
        bool inverse,
        bool isLong,
        uint256 size,
        uint256 entry,
        uint256 mark,
        uint256 collateral,
        int256 funding,
        uint256 borrow,
        uint256 feeBps,
        uint256 mmrBps
    ) internal pure returns (PositionHealth memory h) {
        h.pnl = pnl(inverse, isLong, size, entry, mark);
        h.notional = notional(inverse, size, mark);
        h.closeFee = tradeFee(h.notional, feeBps);
        h.equity = equity(collateral, h.pnl, funding, borrow, h.closeFee);
        h.maintenance = maintenanceMargin(h.notional, mmrBps);
        h.liquidatable = h.equity < h.maintenance.toInt256();
    }

    /// @notice Closed-form liquidation price (SPEC 9.3).
    ///         Long: liquidatable iff price <= result (0 = never, type(uint256).max = always).
    ///         Short: liquidatable iff price >= result (type(uint256).max = never, 0 = always).
    ///         Rounding: long Ceil, short Floor (towards the trader's danger side).
    function liquidationPrice(
        bool inverse,
        bool isLong,
        uint256 size,
        uint256 entry,
        int256 netCollateral,
        uint256 feeBps,
        uint256 mmrBps
    ) internal pure returns (uint256) {
        uint256 m = feeBps + mmrBps;
        if (m >= BPS) revert PerpsMathMarginTooHigh();
        if (size == 0) revert PerpsMathZeroSize();
        if (entry == 0) revert PerpsMathZeroPrice();
        if (!inverse) {
            int256 base = (size * entry * BPS).toInt256();
            int256 coll = netCollateral * (E36 * BPS).toInt256();
            if (isLong) {
                int256 num = base - coll;
                if (num <= 0) return 0;
                // forge-lint: disable-next-line(unsafe-typecast)
                return Math.ceilDiv(uint256(num), size * (BPS - m)); // Ceil; num > 0 checked above
            }
            int256 numS = base + coll;
            if (numS <= 0) return 0;
            // forge-lint: disable-next-line(unsafe-typecast)
            return uint256(numS) / (size * (BPS + m)); // Floor; numS > 0 checked above
        }
        uint256 s = size * SATS_PER_BTC;
        int256 ce = netCollateral * entry.toInt256();
        if (isLong) {
            int256 x = ce + s.toInt256();
            if (x <= 0) return type(uint256).max;
            // forge-lint: disable-next-line(unsafe-typecast)
            return Math.mulDiv(s * (BPS + m), entry, BPS * uint256(x), Math.Rounding.Ceil);
        }
        int256 y = s.toInt256() - ce;
        if (y <= 0) return type(uint256).max;
        // forge-lint: disable-next-line(unsafe-typecast)
        return Math.mulDiv(s * (BPS - m), entry, BPS * uint256(y), Math.Rounding.Floor);
    }

    // -----------------------------------------------------------------------------------------------
    // Reserve, caps, limits (SPEC 10)
    // -----------------------------------------------------------------------------------------------

    function maxPayoutReserve(uint256 collateral, uint256 maxProfitMultiple) internal pure returns (uint256) {
        return collateral * maxProfitMultiple;
    }

    /// @notice Realised profit never exceeds the position's reserve.
    function cappedPnl(int256 pnl_, uint256 reserve) internal pure returns (int256) {
        int256 r = reserve.toInt256();
        return pnl_ < r ? pnl_ : r;
    }

    function withinLeverage(uint256 notionalSats, uint256 collateral, uint256 maxLeverageX)
        internal
        pure
        returns (bool)
    {
        return notionalSats <= collateral * maxLeverageX;
    }

    function withinUtilisation(uint256 reservedAfter, uint256 assets, uint256 maxUtilBps) internal pure returns (bool) {
        return reservedAfter * BPS <= assets * maxUtilBps;
    }

    // -----------------------------------------------------------------------------------------------
    // Pool NAV aggregates (SPEC 11)
    // -----------------------------------------------------------------------------------------------

    /// @notice Linear accumulator contribution: size * entry (sats * 1e36), exact.
    function linearEntryAcc(uint256 size, uint256 entry) internal pure returns (uint256) {
        return size * entry;
    }

    /// @notice Inverse (1/price) accumulator contribution: size * 1e44 / entry (sats * 1e36).
    ///         Rounding: long Ceil, short Floor (both overstate the trader side so NAV is never overstated).
    function inverseEntryAcc(bool isLong, uint256 size, uint256 entry) internal pure returns (uint256) {
        if (entry == 0) revert PerpsMathZeroPrice();
        return Math.mulDiv(size, E44, entry, isLong ? Math.Rounding.Ceil : Math.Rounding.Floor);
    }

    function entryAcc(bool inverse, bool isLong, uint256 size, uint256 entry) internal pure returns (uint256) {
        return inverse ? inverseEntryAcc(isLong, size, entry) : linearEntryAcc(size, entry);
    }

    /// @notice Unrealised pnl of a whole market side from its accumulators. Rounding: Ceil (towards the trader,
    ///         so NAV is conservative). Inverse "current" term: long Floor, short Ceil (same reason).
    function sidePnl(bool inverse, bool isLong, uint256 totalSize, uint256 acc, uint256 price)
        internal
        pure
        returns (int256)
    {
        if (price == 0) revert PerpsMathZeroPrice();
        int256 diff;
        if (!inverse) {
            int256 cur = (totalSize * price).toInt256();
            diff = isLong ? cur - acc.toInt256() : acc.toInt256() - cur;
        } else if (isLong) {
            diff = acc.toInt256() - Math.mulDiv(totalSize, E44, price, Math.Rounding.Floor).toInt256();
        } else {
            diff = Math.mulDiv(totalSize, E44, price, Math.Rounding.Ceil).toInt256() - acc.toInt256();
        }
        return _divS(diff, E36, Dir.Ceil);
    }

    /// @notice clamp(pnl, -collateral, reserve).
    function cappedSidePnl(int256 pnl_, uint256 collateral, uint256 reserve) internal pure returns (int256) {
        int256 lo = -collateral.toInt256();
        int256 hi = reserve.toInt256();
        if (pnl_ < lo) return lo;
        if (pnl_ > hi) return hi;
        return pnl_;
    }
}
