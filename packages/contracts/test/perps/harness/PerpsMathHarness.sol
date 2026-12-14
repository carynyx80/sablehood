// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsMath} from "../../../src/perps/PerpsMath.sol";

/// @notice Test-only external wrapper around the internal PerpsMath library.
contract PerpsMathHarness {
    function linearPnl(bool l, uint256 s, uint256 e, uint256 x) external pure returns (int256) {
        return PerpsMath.linearPnl(l, s, e, x);
    }

    function inversePnl(bool l, uint256 s, uint256 e, uint256 x) external pure returns (int256) {
        return PerpsMath.inversePnl(l, s, e, x);
    }

    function linearNotional(uint256 s, uint256 p) external pure returns (uint256) {
        return PerpsMath.linearNotional(s, p);
    }

    function inverseNotional(uint256 s, uint256 p) external pure returns (uint256) {
        return PerpsMath.inverseNotional(s, p);
    }

    function tradeFee(uint256 n, uint256 b) external pure returns (uint256) {
        return PerpsMath.tradeFee(n, b);
    }

    function skewFee(uint256 n, uint256 fb, uint256 cap, int256 s0, int256 s1, uint256 sc)
        external
        pure
        returns (PerpsMath.SkewFee memory)
    {
        return PerpsMath.skewFee(n, fb, cap, s0, s1, sc);
    }

    function feeSplit(uint256 f) external pure returns (uint256, uint256, uint256) {
        return PerpsMath.feeSplit(f);
    }

    function fundingRate(uint256 k, uint256 mr, int256 s, uint256 sc) external pure returns (int256) {
        return PerpsMath.fundingRate(k, mr, s, sc);
    }

    function fundingIndexDelta(bool inv, int256 r, uint256 dt, uint256 p) external pure returns (int256) {
        return PerpsMath.fundingIndexDelta(inv, r, dt, p);
    }

    function fundingOwed(bool l, uint256 s, int256 d) external pure returns (int256) {
        return PerpsMath.fundingOwed(l, s, d);
    }

    function fundingAccrual(
        bool inv,
        uint256 k,
        uint256 mr,
        int256 sk,
        uint256 sc,
        uint256 dt,
        uint256 p,
        bool l,
        uint256 s
    ) external pure returns (int256, int256, int256) {
        return PerpsMath.fundingAccrual(inv, k, mr, sk, sc, dt, p, l, s);
    }

    function borrowRate(uint256 f, uint256 r, uint256 a) external pure returns (uint256) {
        return PerpsMath.borrowRate(f, r, a);
    }

    function borrowIndexDelta(bool inv, uint256 r, uint256 dt, uint256 p) external pure returns (uint256) {
        return PerpsMath.borrowIndexDelta(inv, r, dt, p);
    }

    function borrowOwed(uint256 s, uint256 d) external pure returns (uint256) {
        return PerpsMath.borrowOwed(s, d);
    }

    function equity(uint256 c, int256 p, int256 f, uint256 b, uint256 cf) external pure returns (int256) {
        return PerpsMath.equity(c, p, f, b, cf);
    }

    function maintenanceMargin(uint256 n, uint256 r) external pure returns (uint256) {
        return PerpsMath.maintenanceMargin(n, r);
    }

    function isLiquidatable(int256 e, uint256 n, uint256 r) external pure returns (bool) {
        return PerpsMath.isLiquidatable(e, n, r);
    }

    function liquidationSplit(uint256 c, int256 p, int256 f, uint256 b, uint256 cf, uint256 n, uint256 lf)
        external
        pure
        returns (PerpsMath.LiquidationSplit memory)
    {
        return PerpsMath.liquidationSplit(c, p, f, b, cf, n, lf);
    }

    function positionHealth(
        bool inv,
        bool l,
        uint256 s,
        uint256 e,
        uint256 mark,
        uint256 c,
        int256 f,
        uint256 b,
        uint256 fb,
        uint256 mmr
    ) external pure returns (PerpsMath.PositionHealth memory) {
        return PerpsMath.positionHealth(inv, l, s, e, mark, c, f, b, fb, mmr);
    }

    function liquidationPrice(bool inv, bool l, uint256 s, uint256 e, int256 nc, uint256 fb, uint256 mmr)
        external
        pure
        returns (uint256)
    {
        return PerpsMath.liquidationPrice(inv, l, s, e, nc, fb, mmr);
    }

    function maxPayoutReserve(uint256 c, uint256 k) external pure returns (uint256) {
        return PerpsMath.maxPayoutReserve(c, k);
    }

    function cappedPnl(int256 p, uint256 r) external pure returns (int256) {
        return PerpsMath.cappedPnl(p, r);
    }

    function withinLeverage(uint256 n, uint256 c, uint256 l) external pure returns (bool) {
        return PerpsMath.withinLeverage(n, c, l);
    }

    function withinUtilisation(uint256 r, uint256 a, uint256 u) external pure returns (bool) {
        return PerpsMath.withinUtilisation(r, a, u);
    }

    function linearEntryAcc(uint256 s, uint256 e) external pure returns (uint256) {
        return PerpsMath.linearEntryAcc(s, e);
    }

    function inverseEntryAcc(bool l, uint256 s, uint256 e) external pure returns (uint256) {
        return PerpsMath.inverseEntryAcc(l, s, e);
    }

    function sidePnl(bool inv, bool l, uint256 t, uint256 a, uint256 p) external pure returns (int256) {
        return PerpsMath.sidePnl(inv, l, t, a, p);
    }

    function cappedSidePnl(int256 p, uint256 c, uint256 r) external pure returns (int256) {
        return PerpsMath.cappedSidePnl(p, c, r);
    }
}
