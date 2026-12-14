// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PerpsMath} from "./PerpsMath.sol";
import {SablePerpsEntry} from "./SablePerpsEntry.sol";
import {ISableRiskConfig} from "./interfaces/ISableRiskConfig.sol";
import {ISablePool} from "./interfaces/ISablePool.sol";

/// @title SablePerpsCalc
/// @notice Stateless settlement and risk computation for SablePerps: what an increase, decrease, liquidation or
///         accrual would do to a position or market and where its sats go, reading the current parameters from
///         SableRiskConfig and the pool's reserve/assets. It holds no state (two immutables) and moves no tokens;
///         SablePerps holds every bit of state, moves every token and calls this contract with STATICCALL. It is a
///         separate deployment only because the whole logic does not fit EIP-170 in one contract (no DELEGATECALL,
///         no proxy). Anyone can call it for quotes. All formulas are PerpsMath (KAT-locked) plus
///         SablePerpsEntry.averageEntry.
contract SablePerpsCalc {
    using SafeCast for uint256;

    ISableRiskConfig public immutable riskConfig;
    ISablePool public immutable pool;

    error ZeroAddress();

    constructor(ISableRiskConfig riskConfig_, ISablePool pool_) {
        if (address(riskConfig_) == address(0) || address(pool_) == address(0)) revert ZeroAddress();
        riskConfig = riskConfig_;
        pool = pool_;
    }

    enum CancelReason {
        None, // never emitted: marks success
        ByOwner,
        Expired,
        PriceOutsideAcceptable,
        MarketNotOpen,
        MarketFrozen,
        NoPosition,
        BelowMinSize,
        OiCapExceeded,
        BlockNotionalCapExceeded,
        LeverageExceeded,
        UtilisationExceeded,
        InsufficientCollateral,
        Liquidatable
    }

    struct Position {
        uint256 size; // size units (token units * 1e18 linear, USD * 1e18 inverse)
        uint256 entry; // average entry price
        uint256 collateral; // sats
        uint256 reserve; // sats reserved in the pool (max payout)
        int256 fundingIndex; // market funding index at the last settlement
        uint256 borrowIndex; // market borrow index at the last settlement
        bool isLong;
    }

    /// Market state passed by SablePerps (indices already accrued to now).
    struct MarketIn {
        uint256 id;
        bool inverse;
        uint256 price;
        int256 skew; // OI_long - OI_short before the action
        int256 fundingIndex;
        uint256 borrowIndex;
    }

    /// Increase order inputs besides the market and the position.
    struct IncreaseArgs {
        bool isLong;
        uint256 sizeDelta;
        uint256 collateralDelta;
        bool singleSource; // halve the OI cap
        uint256 sideOI; // current OI of the position's side
        uint256 blockUsed; // notional the account already opened in this market in this block
    }

    /// Market inputs at the moment of the action, with the current parameters (internal).
    struct Market {
        bool inverse;
        uint256 price;
        int256 skew; // OI_long - OI_short before the action
        int256 fundingIndex;
        uint256 borrowIndex;
        uint256 skewFeeCapBps;
        uint256 maxProfitMultiple;
        ISableRiskConfig.MarketParams mp;
    }

    /// Cash allocation of a settlement.
    struct Flow {
        int256 funding; // signed funding settled by the position (+ = paid into the funding float)
        uint256 borrow; // borrow fee owed
        uint256 shortfall; // funding the position cannot pay (to be covered by the pool)
        int256 profit; // capped realised pnl: > 0 paid by the pool out of released reserve, < 0 a loss
        uint256 release; // reserve released
        uint256 lossPaid; // realised loss paid to the pool
        uint256 borrowPaid; // borrow fee paid to the pool
        uint256 feePaid; // trading fee paid (split 60/10/30)
        uint256 rest; // what is left for the trader (decrease) or the liquidator + pool (liquidation)
        uint256 toPoolLiq; // liquidation remainder to the pool
        uint256 accOld; // entry accumulator contribution before (SPEC 11)
        uint256 accNew; // entry accumulator contribution after
    }

    struct IncreaseIn {
        Market m;
        Position old; // size 0 for a new position
        bool isLong;
        uint256 sizeDelta;
        uint256 collateralDelta;
        bool singleSource; // halve the OI cap
        uint256 sideOI; // current OI of the position's side
        uint256 blockUsed; // notional the account already opened in this market in this block
        uint256 poolReserved;
        uint256 poolAssets;
        uint256 maxUtilisationBps;
    }

    struct IncreaseOut {
        CancelReason reason;
        uint256 notional; // of sizeDelta
        uint256 blockUsed; // per-block notional after this trade
        uint256 reserveAdd; // to pool.reserve
        Position nw;
        Flow flow; // funding, borrow (paid in full), fee, release
    }

    struct DecreaseIn {
        Market m;
        Position old;
        uint256 sizeDelta; // requested; clamped to the size, and to a full close below minSize
        uint256 collateralOut; // sats moved to free collateral on a partial decrease
    }

    struct DecreaseOut {
        CancelReason reason;
        uint256 sizeDelta; // executed
        uint256 notional;
        uint256 payout; // sats to free collateral
        Position nw; // size 0 on a full close
        Flow flow;
    }

    struct LiquidationOut {
        bool liquidatable;
        int256 pnl; // capped
        uint256 liquidatorReward;
        uint256 badDebt;
        PerpsMath.PositionHealth health;
        Flow flow;
    }

    // ------------------------------------------------------------------------------------------ accrual

    /// @notice Funding and borrow index deltas for `dt` seconds at `m.price` with skew `m.skew`.
    /// @return rate funding rate per second (1e18 = 100 %); dF funding index delta; dB borrow index delta
    function indexDeltas(MarketIn memory m, uint256 dt) external view returns (int256 rate, int256 dF, uint256 dB) {
        ISableRiskConfig rc = riskConfig;
        rate = PerpsMath.fundingRate(rc.fundingK(), rc.fundingMaxRate(), m.skew, rc.marketParams(m.id).skewScale);
        dF = PerpsMath.fundingIndexDelta(m.inverse, rate, dt, m.price);
        dB = PerpsMath.borrowIndexDelta(
            m.inverse, PerpsMath.borrowRate(rc.borrowRateAtFullUtil(), pool.reserved(), pool.totalAssets()), dt, m.price
        );
    }

    function _ctx(MarketIn memory mi) internal view returns (Market memory m) {
        m.inverse = mi.inverse;
        m.price = mi.price;
        m.skew = mi.skew;
        m.fundingIndex = mi.fundingIndex;
        m.borrowIndex = mi.borrowIndex;
        m.skewFeeCapBps = riskConfig.skewFeeCapBps();
        m.maxProfitMultiple = riskConfig.maxProfitMultiple();
        m.mp = riskConfig.marketParams(mi.id);
    }

    /// @notice Funding (signed, + = owed by the trader) and borrow fee owed by `p` at the market's indices.
    function owed(Position memory p, int256 fundingIndex, uint256 borrowIndex)
        public
        pure
        returns (int256 funding, uint256 borrow)
    {
        if (p.size == 0) return (0, 0);
        funding = PerpsMath.fundingOwed(p.isLong, p.size, fundingIndex - p.fundingIndex);
        borrow = PerpsMath.borrowOwed(p.size, borrowIndex - p.borrowIndex);
    }

    /// @notice Entry accumulator contribution of a position (SPEC 11), 0 for an empty one.
    function entryAcc(bool inverse, Position memory p) public pure returns (uint256) {
        return p.size == 0 ? 0 : PerpsMath.entryAcc(inverse, p.isLong, p.size, p.entry);
    }

    /// @notice Minimum order size of `market` (anti-dust).
    function minSize(uint256 market) external view returns (uint256) {
        return riskConfig.marketParams(market).minSize;
    }

    // ------------------------------------------------------------------------------------------ increase

    /// @notice Settles funding/borrow, charges the open fee (incl. skew fee) and checks min size, OI cap (halved
    ///         when single-source), per-block notional cap, leverage, health and utilisation.
    function increase(MarketIn memory mi, Position memory old, IncreaseArgs memory x)
        external
        view
        returns (IncreaseOut memory)
    {
        return _increase(
            IncreaseIn({
                m: _ctx(mi),
                old: old,
                isLong: x.isLong,
                sizeDelta: x.sizeDelta,
                collateralDelta: x.collateralDelta,
                singleSource: x.singleSource,
                sideOI: x.sideOI,
                blockUsed: x.blockUsed,
                poolReserved: pool.reserved(),
                poolAssets: pool.totalAssets(),
                maxUtilisationBps: riskConfig.maxUtilisationBps()
            })
        );
    }

    function _increase(IncreaseIn memory a) internal pure returns (IncreaseOut memory r) {
        Flow memory fl = r.flow;
        Position memory nw = r.nw;
        (fl.funding, fl.borrow) = owed(a.old, a.m.fundingIndex, a.m.borrowIndex);
        fl.borrowPaid = fl.borrow;
        int256 coll = a.old.collateral.toInt256() - fl.funding - fl.borrow.toInt256() + a.collateralDelta.toInt256();
        nw.isLong = a.isLong;
        nw.size = a.old.size + a.sizeDelta;
        nw.entry = a.old.entry;
        nw.fundingIndex = a.m.fundingIndex;
        nw.borrowIndex = a.m.borrowIndex;
        if (a.sizeDelta != 0) {
            (r.reason, coll) = _open(a, r, coll);
            if (r.reason != CancelReason.None) return r;
        } else if (coll <= 0) {
            r.reason = CancelReason.InsufficientCollateral;
            return r;
        }
        nw.collateral = uint256(coll);
        nw.reserve = PerpsMath.maxPayoutReserve(nw.collateral, a.m.maxProfitMultiple);
        if (nw.reserve > a.old.reserve) {
            r.reserveAdd = nw.reserve - a.old.reserve;
            if (!PerpsMath.withinUtilisation(a.poolReserved + r.reserveAdd, a.poolAssets, a.maxUtilisationBps)) {
                if (a.sizeDelta != 0) {
                    r.reason = CancelReason.UtilisationExceeded;
                    return r;
                }
                // collateral-only add: keep the current payout cap rather than refuse the margin top-up
                nw.reserve = a.old.reserve;
                r.reserveAdd = 0;
            }
        } else {
            fl.release = a.old.reserve - nw.reserve;
        }
        fl.accOld = entryAcc(a.m.inverse, a.old);
        fl.accNew = entryAcc(a.m.inverse, nw);
    }

    function _open(IncreaseIn memory a, IncreaseOut memory r, int256 coll)
        internal
        pure
        returns (CancelReason, int256)
    {
        ISableRiskConfig.MarketParams memory mp = a.m.mp;
        if (a.sizeDelta < mp.minSize) return (CancelReason.BelowMinSize, coll);
        uint256 cap = a.isLong ? mp.oiCapLong : mp.oiCapShort;
        if (a.singleSource) cap /= 2;
        if (a.sideOI + a.sizeDelta > cap) return (CancelReason.OiCapExceeded, coll);
        r.notional = PerpsMath.notional(a.m.inverse, a.sizeDelta, a.m.price);
        r.blockUsed = a.blockUsed + r.notional;
        if (r.blockUsed > mp.perBlockNotionalCapSats) return (CancelReason.BlockNotionalCapExceeded, coll);
        int256 sd = a.isLong ? a.sizeDelta.toInt256() : -a.sizeDelta.toInt256();
        r.flow.feePaid =
        PerpsMath.skewFee(r.notional, mp.feeBps, a.m.skewFeeCapBps, a.m.skew, a.m.skew + sd, mp.skewScale).fee;
        coll -= r.flow.feePaid.toInt256();
        if (coll <= 0) return (CancelReason.InsufficientCollateral, coll);
        Position memory nw = r.nw;
        nw.entry = a.old.size == 0
            ? a.m.price
            : SablePerpsEntry.averageEntry(a.m.inverse, a.isLong, a.old.size, a.old.entry, a.sizeDelta, a.m.price);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 c = uint256(coll); // coll > 0 checked above
        if (!PerpsMath.withinLeverage(PerpsMath.notional(a.m.inverse, nw.size, a.m.price), c, mp.maxLeverageX)) {
            return (CancelReason.LeverageExceeded, coll);
        }
        if (PerpsMath.positionHealth(a.m.inverse, a.isLong, nw.size, nw.entry, a.m.price, c, 0, 0, mp.feeBps, mp.mmrBps)
            .liquidatable) return (CancelReason.Liquidatable, coll);
        return (CancelReason.None, coll);
    }

    // ------------------------------------------------------------------------------------------ decrease

    /// @notice Realises pnl on the closed part (capped at the released reserve), charges the close fee (incl. skew
    ///         fee), settles funding/borrow. A full close pays the trader what is left (possibly 0, with any funding
    ///         it cannot pay as `shortfall`); a partial decrease must pay everything and leave a healthy position.
    function decrease(MarketIn memory mi, Position memory old, uint256 sizeDelta, uint256 collateralOut)
        external
        view
        returns (DecreaseOut memory)
    {
        return _decrease(DecreaseIn({m: _ctx(mi), old: old, sizeDelta: sizeDelta, collateralOut: collateralOut}));
    }

    function _decrease(DecreaseIn memory a) internal pure returns (DecreaseOut memory r) {
        Position memory old = a.old;
        ISableRiskConfig.MarketParams memory mp = a.m.mp;
        r.sizeDelta = Math.min(a.sizeDelta, old.size);
        // never leave a position below the minimum size: close it
        if (r.sizeDelta != 0 && old.size - r.sizeDelta < mp.minSize) r.sizeDelta = old.size;
        (int256 funding, uint256 borrow) = owed(old, a.m.fundingIndex, a.m.borrowIndex);
        int256 pnl;
        uint256 fee;
        uint256 releaseShare;
        if (r.sizeDelta != 0) {
            releaseShare = r.sizeDelta == old.size
                ? old.reserve
                : Math.mulDiv(old.reserve, r.sizeDelta, old.size, Math.Rounding.Ceil); // Ceil: towards the pool
            pnl = PerpsMath.cappedPnl(
                PerpsMath.pnl(a.m.inverse, old.isLong, r.sizeDelta, old.entry, a.m.price), releaseShare
            );
            r.notional = PerpsMath.notional(a.m.inverse, r.sizeDelta, a.m.price);
            int256 sd = old.isLong ? -r.sizeDelta.toInt256() : r.sizeDelta.toInt256();
            fee = PerpsMath.skewFee(r.notional, mp.feeBps, a.m.skewFeeCapBps, a.m.skew, a.m.skew + sd, mp.skewScale).fee;
        }
        r.flow = _allocate(old.collateral, pnl, funding, borrow, fee);
        r.flow.accOld = entryAcc(a.m.inverse, old);
        if (r.sizeDelta == old.size) {
            r.payout = r.flow.rest;
            r.flow.release = old.reserve;
            return r;
        }
        // Partial: rest == collateral + pnl - funding - borrow - fee whenever that is >= 0 (everything paid).
        if (r.flow.rest <= a.collateralOut) {
            r.reason = CancelReason.InsufficientCollateral;
            return r;
        }
        _partial(a, r, releaseShare);
    }

    function _partial(DecreaseIn memory a, DecreaseOut memory r, uint256 releaseShare) internal pure {
        ISableRiskConfig.MarketParams memory mp = a.m.mp;
        Position memory nw = r.nw;
        r.payout = a.collateralOut;
        nw.size = a.old.size - r.sizeDelta;
        nw.entry = a.old.entry;
        nw.collateral = r.flow.rest - a.collateralOut;
        nw.fundingIndex = a.m.fundingIndex;
        nw.borrowIndex = a.m.borrowIndex;
        nw.isLong = a.old.isLong;
        if (
            a.collateralOut != 0
                && !PerpsMath.withinLeverage(
                    PerpsMath.notional(a.m.inverse, nw.size, a.m.price), nw.collateral, mp.maxLeverageX
                )
        ) {
            r.reason = CancelReason.LeverageExceeded;
            return;
        }
        if (PerpsMath.positionHealth(
                a.m.inverse, nw.isLong, nw.size, nw.entry, a.m.price, nw.collateral, 0, 0, mp.feeBps, mp.mmrBps
            )
            .liquidatable) {
            r.reason = CancelReason.Liquidatable;
            return;
        }
        nw.reserve =
            Math.min(a.old.reserve - releaseShare, PerpsMath.maxPayoutReserve(nw.collateral, a.m.maxProfitMultiple));
        r.flow.release = a.old.reserve - nw.reserve;
        r.flow.accNew = entryAcc(a.m.inverse, nw);
    }

    // ------------------------------------------------------------------------------------------ liquidation

    /// @notice Liquidation at the oracle price iff PerpsMath.positionHealth says liquidatable (P4); split per
    ///         PerpsMath.liquidationSplit (pnl capped at the position's reserve).
    function liquidation(MarketIn memory mi, Position memory p) external view returns (LiquidationOut memory r) {
        Market memory m = _ctx(mi);
        uint256 liqFeeBps = riskConfig.liqFeeBps();
        (int256 funding, uint256 borrow) = owed(p, m.fundingIndex, m.borrowIndex);
        r.health = PerpsMath.positionHealth(
            m.inverse, p.isLong, p.size, p.entry, m.price, p.collateral, funding, borrow, m.mp.feeBps, m.mp.mmrBps
        );
        r.liquidatable = r.health.liquidatable;
        if (!r.liquidatable) return r;
        r.pnl = PerpsMath.cappedPnl(r.health.pnl, p.reserve);
        PerpsMath.LiquidationSplit memory s = PerpsMath.liquidationSplit(
            p.collateral, r.pnl, funding, borrow, r.health.closeFee, r.health.notional, liqFeeBps
        );
        r.flow = _allocate(p.collateral, r.pnl, funding, borrow, r.health.closeFee);
        r.flow.toPoolLiq = s.toPool;
        r.flow.release = p.reserve;
        r.flow.accOld = entryAcc(m.inverse, p);
        r.liquidatorReward = s.liquidatorReward;
        r.badDebt = s.badDebt;
    }

    // ------------------------------------------------------------------------------------------ views

    /// @notice Health at `m.price` with funding/borrow at the market indices, plus the liquidation price
    ///         (SPEC 9.3: long liquidatable at or below, short at or above; 0 / type(uint256).max sentinels).
    function health(MarketIn memory mi, Position memory p)
        external
        view
        returns (PerpsMath.PositionHealth memory h, int256 funding, uint256 borrow, uint256 liqPrice)
    {
        Market memory m = _ctx(mi);
        (funding, borrow) = owed(p, m.fundingIndex, m.borrowIndex);
        h = PerpsMath.positionHealth(
            m.inverse, p.isLong, p.size, p.entry, m.price, p.collateral, funding, borrow, m.mp.feeBps, m.mp.mmrBps
        );
        liqPrice = PerpsMath.liquidationPrice(
            m.inverse,
            p.isLong,
            p.size,
            p.entry,
            p.collateral.toInt256() - funding - borrow.toInt256(),
            m.mp.feeBps,
            m.mp.mmrBps
        );
    }

    // ------------------------------------------------------------------------------------------ internal

    /// Funding first (owed to other traders), then realised loss and borrow (owed to the pool), then the trading
    /// fee; `rest` is what remains. Funding the position cannot pay becomes `shortfall`.
    function _allocate(uint256 collateral, int256 capped, int256 funding, uint256 borrow, uint256 fee)
        internal
        pure
        returns (Flow memory fl)
    {
        fl.funding = funding;
        fl.borrow = borrow;
        fl.profit = capped;
        int256 pot = collateral.toInt256() + (capped > 0 ? capped : int256(0)) - funding;
        if (pot < 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            fl.shortfall = uint256(-pot); // pot < 0
            pot = 0;
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 left = uint256(pot); // pot >= 0
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 loss = capped < 0 ? uint256(-capped) : 0; // capped < 0
        fl.lossPaid = Math.min(left, loss);
        left -= fl.lossPaid;
        fl.borrowPaid = Math.min(left, borrow);
        left -= fl.borrowPaid;
        fl.feePaid = Math.min(left, fee);
        fl.rest = left - fl.feePaid;
    }
}
