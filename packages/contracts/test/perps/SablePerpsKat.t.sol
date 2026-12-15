// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {SablePerpsBase} from "./SablePerpsBase.sol";
import {MockAggregator} from "./mocks/MockAggregator.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {SablePerpsCalc} from "../../src/perps/SablePerpsCalc.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";

/// @notice KAT end-to-end: positions built through SablePerps (deposit -> requestOrder -> keeper executeOrder at an
///         oracle price) reproduce kat/perps.json exactly: positionHealth (pnl, notional, close fee, equity,
///         maintenance, liquidatable — and `liquidate` agrees on the boundary), liquidationPrice, linearPnl /
///         inversePnl (realised on close) and tradeFee (charged on open).
/// @dev Every case gets its own market and feeds, so oracle state (circuit breaker after 100x moves) never leaks
///      between cases. Funding, borrow and skew fee are switched off (rates 0, skew-fee cap 0) because the KAT
///      cases isolate one function each. Feeds are set up so the oracle price equals the KAT price exactly:
///      inverse: 18-decimal feed, price = answer; linear: 0-decimal feeds with BTC answer 1e26, price = stock answer.
///      Cases outside what the risk config admits (fee > 100 bps, mmr < 50 bps, leverage > 50x, liquidatable at
///      entry, nonzero funding/borrow inputs) are skipped; each test asserts how many cases ran.
contract SablePerpsKatTest is SablePerpsBase {
    uint256 internal constant DOMAIN = 2 ** 96;
    string internal json;
    uint256 internal nextName = 1000;

    struct Case {
        bool inverse;
        bool isLong;
        uint256 size;
        uint256 entry;
        uint256 collateral;
        uint256 feeBps;
        uint256 mmrBps;
        uint256 lev;
    }

    struct Mkt {
        uint256 id;
        bool inverse;
        MockAggregator feed;
        MockAggregator btc;
        uint256 price;
    }

    function setUp() public override {
        super.setUp();
        json = vm.readFile("../../kat/perps.json");
        _setGlobal(ISableRiskConfig.GlobalParam.SkewFeeCapBps, 0);
        _setGlobal(ISableRiskConfig.GlobalParam.FundingK, 0);
        _setGlobal(ISableRiskConfig.GlobalParam.BorrowRateAtFullUtil, 0);
        _setGlobal(ISableRiskConfig.GlobalParam.MaxProfitMultiple, 20);
        _setGlobal(ISableRiskConfig.GlobalParam.MaxUtilisationBps, 9000);
        // deep pool so profit reserves of large KAT positions fit
        _mint(lp, 1e16);
        vm.prank(lp);
        pool.deposit(1e16, lp);
    }

    // ================================================================== positionHealth / liquidate

    function test_kat_positionHealth_throughContract() public {
        uint256 ran;
        uint256 liquidations;
        uint256 n = vm.parseJsonUint(json, ".count");
        for (uint256 i = 0; i < n; i++) {
            if (!_is(i, "positionHealth")) continue;
            string[] memory a = _args(i);
            if (vm.parseInt(a[6]) != 0 || vm.parseUint(a[7]) != 0) continue; // funding / borrow inputs
            Case memory c = _case(a[0], a[1], a[2], a[3], a[5], a[8], a[9]);
            uint256 price = vm.parseUint(a[4]);
            if (!_feasible(c) || price >= DOMAIN) continue;
            ran++;

            (Mkt memory m, address who) = _openCase(c, i);
            _move(m, price);
            (PerpsMath.PositionHealth memory h, int256 f, uint256 b,, uint256 p) = views.positionHealth(who, m.id);
            string[] memory out = vm.parseJsonStringArray(json, _path(i, ".out"));
            assertEq(p, price, "oracle price");
            assertEq(f, 0);
            assertEq(b, 0);
            assertEq(h.pnl, vm.parseInt(out[0]), _msg(i, "pnl"));
            assertEq(h.notional, vm.parseUint(out[1]), _msg(i, "notional"));
            assertEq(h.closeFee, vm.parseUint(out[2]), _msg(i, "closeFee"));
            assertEq(h.equity, vm.parseInt(out[3]), _msg(i, "equity"));
            assertEq(h.maintenance, vm.parseUint(out[4]), _msg(i, "maintenance"));
            bool liq = vm.parseUint(out[5]) == 1;
            assertEq(h.liquidatable, liq, _msg(i, "liquidatable"));

            // the keeper path agrees with the view on both sides of the boundary
            if (!oracle.getPrice(m.id).liquidationsAllowed) continue;
            if (liq) {
                vm.prank(liquidator);
                perps.liquidate(who, m.id);
                assertEq(_pos(who, m.id).size, 0);
                liquidations++;
            } else {
                vm.expectRevert(SablePerps.NotLiquidatable.selector);
                perps.liquidate(who, m.id);
            }
        }
        emit log_named_uint("positionHealth cases run through SablePerps", ran);
        emit log_named_uint("of which liquidated through liquidate()", liquidations);
        assertGe(ran, 50);
        assertGt(liquidations, 10);
    }

    // ================================================================== liquidationPrice

    function test_kat_liquidationPrice_throughContract() public {
        uint256 ran;
        uint256 n = vm.parseJsonUint(json, ".count");
        for (uint256 i = 0; i < n; i++) {
            if (!_is(i, "liquidationPrice")) continue;
            string[] memory a = _args(i);
            int256 net = vm.parseInt(a[4]);
            if (net <= 0) continue;
            Case memory c = _case(a[0], a[1], a[2], a[3], vm.toString(uint256(net)), a[5], a[6]);
            if (!_feasible(c)) continue;
            ran++;
            (Mkt memory m, address who) = _openCase(c, i);
            (,,, uint256 liqPrice,) = views.positionHealth(who, m.id);
            uint256 want = vm.parseJsonStringArray(json, _path(i, ".out")).length == 1
                ? vm.parseUint(vm.parseJsonStringArray(json, _path(i, ".out"))[0])
                : 0;
            assertEq(liqPrice, want, _msg(i, "liquidationPrice"));
        }
        emit log_named_uint("liquidationPrice cases run through SablePerps", ran);
        assertGe(ran, 18);
    }

    // ================================================================== pnl realised on close

    function test_kat_pnl_realisedOnClose() public {
        uint256 ran;
        uint256 n = vm.parseJsonUint(json, ".count");
        for (uint256 i = 0; i < n; i++) {
            bool lin = _is(i, "linearPnl");
            if (!lin && !_is(i, "inversePnl")) continue;
            if (_pnlCase(i, lin)) ran++;
        }
        emit log_named_uint("pnl cases realised through SablePerps", ran);
        assertGe(ran, 40);
    }

    function _pnlCase(uint256 i, bool lin) internal returns (bool) {
        string[] memory a = _args(i);
        int256 want = vm.parseInt(vm.parseJsonStringArray(json, _path(i, ".out"))[0]);
        uint256 price = vm.parseUint(a[3]);
        Case memory c = Case(!lin, vm.parseUint(a[0]) == 1, vm.parseUint(a[1]), vm.parseUint(a[2]), 0, 0, 50, 50);
        if (c.size == 0 || c.entry == 0 || price == 0 || c.size >= DOMAIN || c.entry >= DOMAIN || price >= DOMAIN) {
            return false;
        }
        // 1x collateral (at least 1 sat); the profit must fit the 20x payout reserve and the pool
        uint256 notional = PerpsMath.notional(c.inverse, c.size, c.entry);
        c.collateral = notional == 0 ? 1 : notional;
        if (c.collateral > 1e12 || (want > 0 && uint256(want) > 20 * c.collateral)) return false;
        if (!_feasible(c)) return false;
        (Mkt memory m, address who) = _openCase(c, i);
        _move(m, price);
        _closeAndCheck(m, who, c, want, i);
        return true;
    }

    function _closeAndCheck(Mkt memory m, address who, Case memory c, int256 want, uint256 i) internal {
        _deposit(who, MIN_FEE);
        vm.prank(who);
        uint256 id = perps.requestOrder(
            m.id, c.isLong, c.size, 0, c.isLong ? 0 : type(uint256).max, MIN_FEE, SablePerps.OrderKind.MarketDecrease
        );
        _stepCase(m);
        vm.recordLogs();
        _execute(id);
        (int256 pnl, uint256 fee, uint256 payout) = _closedLog();
        assertEq(pnl, want, _msg(i, "pnl"));
        assertEq(fee, 0, "feeBps 0");
        int256 expectPayout = int256(c.collateral) + want;
        assertEq(payout, expectPayout > 0 ? uint256(expectPayout) : 0, _msg(i, "payout"));
    }

    // ================================================================== trade fee charged on open

    function test_kat_tradeFee_chargedOnOpen() public {
        uint256 ran;
        uint256 n = vm.parseJsonUint(json, ".count");
        for (uint256 i = 0; i < n; i++) {
            if (_is(i, "tradeFee") && _feeCase(i)) ran++;
        }
        emit log_named_uint("tradeFee cases charged through SablePerps", ran);
        assertGe(ran, 10);
    }

    function _feeCase(uint256 i) internal returns (bool) {
        string[] memory a = _args(i);
        uint256 notional = vm.parseUint(a[0]);
        uint256 bps = vm.parseUint(a[1]);
        uint256 want = vm.parseUint(vm.parseJsonStringArray(json, _path(i, ".out"))[0]);
        // linear market at price 1e26 (1 BTC per token): notional = size / 1e10
        uint256 size = notional * 1e10;
        uint256 coll = notional / 40 + 3; // 2.5% (+3 sats so 1-sat notionals clear maintenance + close fee)
        if (bps > 100 || notional == 0 || size >= DOMAIN || coll > 1e12) return false;
        Mkt memory m = _market(false, bps, 50, 50, 1e26);
        address who = _trader(i);
        // deposit exactly collateral + the KAT fee: the position must keep exactly `coll`
        _deposit(who, coll + want + MIN_FEE);
        vm.prank(who);
        uint256 id = perps.requestOrder(
            m.id, true, size, coll + want, type(uint256).max, MIN_FEE, SablePerps.OrderKind.MarketIncrease
        );
        _stepCase(m);
        vm.recordLogs();
        _execute(id);
        assertEq(_openedFee(), want, _msg(i, "fee"));
        assertEq(_pos(who, m.id).collateral, coll, _msg(i, "collateral after fee"));
        return true;
    }

    // ================================================================== helpers

    function _case(
        string memory inv,
        string memory lg,
        string memory size,
        string memory entry,
        string memory coll,
        string memory fee,
        string memory mmr
    ) internal pure returns (Case memory c) {
        c.inverse = vm.parseUint(inv) == 1;
        c.isLong = vm.parseUint(lg) == 1;
        c.size = vm.parseUint(size);
        c.entry = vm.parseUint(entry);
        c.collateral = vm.parseUint(coll);
        c.feeBps = vm.parseUint(fee);
        c.mmrBps = vm.parseUint(mmr);
        if (c.feeBps + c.mmrBps > 0) c.lev = _min(50, (10_000 - 1) / (c.feeBps + c.mmrBps));
    }

    /// Admissible by SableRiskConfig bounds and by SablePerps' open checks at the entry price.
    function _feasible(Case memory c) internal pure returns (bool) {
        if (c.feeBps > 100 || c.mmrBps < 50 || c.mmrBps > 5000 || c.lev == 0) return false;
        if (c.size == 0 || c.collateral == 0 || c.entry == 0) return false;
        // single-source markets halve the OI cap (uint96 max) -> size < 2^95
        if (c.size >= DOMAIN / 2 || c.entry >= DOMAIN || c.collateral > 1e12) return false;
        uint256 n = PerpsMath.notional(c.inverse, c.size, c.entry);
        if (n == 0 || n > c.lev * c.collateral) return false;
        return !PerpsMath.positionHealth(
            c.inverse, c.isLong, c.size, c.entry, c.entry, c.collateral, 0, 0, c.feeBps, c.mmrBps
        )
        .liquidatable;
    }

    /// New market + feeds at `entry`, opens the case's position with exactly `collateral` left after the open fee.
    function _openCase(Case memory c, uint256 i) internal returns (Mkt memory m, address who) {
        m = _market(c.inverse, c.feeBps, c.mmrBps, c.lev, c.entry);
        who = _trader(i);
        uint256 fee = PerpsMath.tradeFee(PerpsMath.notional(c.inverse, c.size, c.entry), c.feeBps);
        _deposit(who, c.collateral + fee + MIN_FEE);
        vm.prank(who);
        uint256 id = perps.requestOrder(
            m.id,
            c.isLong,
            c.size,
            c.collateral + fee,
            c.isLong ? type(uint256).max : 0,
            MIN_FEE,
            SablePerps.OrderKind.MarketIncrease
        );
        _stepCase(m);
        _execute(id);
        SablePerpsCalc.Position memory p = _pos(who, m.id);
        assertEq(p.size, c.size, "size");
        assertEq(p.entry, c.entry, "entry = oracle price");
        assertEq(p.collateral, c.collateral, "collateral after fee");
    }

    function _market(bool inverse, uint256 feeBps, uint256 mmrBps, uint256 lev, uint256 price)
        internal
        returns (Mkt memory m)
    {
        m.inverse = inverse;
        m.price = price;
        ISableRiskConfig.MarketParams memory p = btcParams();
        p.feeBps = feeBps;
        p.mmrBps = mmrBps;
        p.maxLeverageX = lev;
        p.maxMoveBps = 5000;
        p.skewScale = 1;
        p.oiCapLong = type(uint96).max;
        p.oiCapShort = type(uint96).max;
        p.minSize = 1;
        p.perBlockNotionalCapSats = type(uint96).max;
        ISableRiskConfig.OracleConfig memory cfg;
        if (inverse) {
            m.feed = new MockAggregator(18);
            cfg = inverseCfg(address(m.feed), address(0));
        } else {
            m.feed = new MockAggregator(0);
            m.btc = new MockAggregator(0);
            cfg = linearCfg(address(m.feed), address(0), address(m.btc), address(0), address(0), 0);
        }
        _push(m);
        vm.prank(gov);
        m.id = rc.addMarket(bytes32(nextName++), p, cfg);
        oracle.updatePrice(m.id);
        assertEq(_price(m.id), price, "feed set-up reproduces the KAT price");
    }

    function _push(Mkt memory m) internal {
        m.feed.push(int256(m.price));
        if (address(m.btc) != address(0)) m.btc.push(1e26);
    }

    function _stepCase(Mkt memory m) internal {
        vm.warp(block.timestamp + 1);
        vm.roll(block.number + 1);
        _push(m);
        _pushPrices();
    }

    function _move(Mkt memory m, uint256 price) internal {
        m.price = price;
        _stepCase(m);
        oracle.updatePrice(m.id);
    }

    function _trader(uint256 i) internal returns (address who) {
        who = makeAddr(string.concat("kat-", vm.toString(i)));
        _mint(who, 3e12);
        vm.prank(who);
        sats.approve(address(perps), type(uint256).max);
    }

    function _closedLog() internal returns (int256 pnl, uint256 fee, uint256 payout) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("PositionClosed(address,uint256,uint256,int256,uint256,uint256)");
        for (uint256 k = 0; k < logs.length; k++) {
            if (logs[k].emitter == address(perps) && logs[k].topics[0] == sig) {
                (, pnl, fee, payout) = abi.decode(logs[k].data, (uint256, int256, uint256, uint256));
                return (pnl, fee, payout);
            }
        }
        revert("no PositionClosed");
    }

    function _openedFee() internal returns (uint256 fee) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("PositionOpened(address,uint256,bool,uint256,uint256,uint256,uint256,uint256)");
        for (uint256 k = 0; k < logs.length; k++) {
            if (logs[k].emitter == address(perps) && logs[k].topics[0] == sig) {
                (,,,,, fee) = abi.decode(logs[k].data, (bool, uint256, uint256, uint256, uint256, uint256));
                return fee;
            }
        }
        revert("no PositionOpened");
    }

    function _is(uint256 i, string memory fn) internal view returns (bool) {
        return keccak256(bytes(vm.parseJsonString(json, _path(i, ".fn")))) == keccak256(bytes(fn));
    }

    function _args(uint256 i) internal view returns (string[] memory) {
        return vm.parseJsonStringArray(json, _path(i, ".args"));
    }

    function _path(uint256 i, string memory leaf) internal pure returns (string memory) {
        return string.concat(".cases[", vm.toString(i), "]", leaf);
    }

    function _msg(uint256 i, string memory what) internal pure returns (string memory) {
        return string.concat("kat case index ", vm.toString(i), ": ", what);
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }
}
