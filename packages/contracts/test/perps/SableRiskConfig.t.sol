// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsFixtures} from "./PerpsFixtures.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";

contract SableRiskConfigTest is PerpsFixtures {
    SableRiskConfig internal rc;
    address internal gov = makeAddr("governor");
    address internal feedA = makeAddr("feedA");
    address internal feedB = makeAddr("feedB");
    address internal feedC = makeAddr("feedC");

    event MarketAdded(
        uint256 indexed marketId,
        bytes32 indexed name,
        ISableRiskConfig.MarketParams params,
        ISableRiskConfig.OracleConfig oracle
    );
    event MarketParamsUpdated(
        uint256 indexed marketId, ISableRiskConfig.MarketParams oldParams, ISableRiskConfig.MarketParams newParams
    );
    event OracleConfigUpdated(
        uint256 indexed marketId, ISableRiskConfig.OracleConfig oldConfig, ISableRiskConfig.OracleConfig newConfig
    );
    event CloseOnlySet(uint256 indexed marketId, bool oldValue, bool newValue);
    event GlobalParamUpdated(ISableRiskConfig.GlobalParam indexed param, uint256 oldValue, uint256 newValue);

    function setUp() public {
        rc = new SableRiskConfig(gov);
    }

    function _addBtc() internal returns (uint256) {
        vm.prank(gov);
        return rc.addMarket("BTC-USD", btcParams(), inverseCfg(feedA, address(0)));
    }

    function test_constructor_zeroGovernorReverts() public {
        vm.expectRevert(ISableRiskConfig.ZeroAddress.selector);
        new SableRiskConfig(address(0));
    }

    function test_defaults_matchRiskTs() public view {
        assertEq(rc.governor(), gov);
        assertEq(rc.skewFeeCapBps(), 20);
        assertEq(rc.maxProfitMultiple(), 9);
        assertEq(rc.maxUtilisationBps(), 8000);
        assertEq(rc.liqFeeBps(), 50);
        assertEq(rc.lpCooldownSec(), 48 hours);
        assertEq(rc.maxExecutionDelaySec(), 120);
        assertEq(rc.fundingK(), 1e9);
        assertEq(rc.fundingMaxRate(), 3e9);
        assertEq(rc.borrowRateAtFullUtil(), 1e9);
        assertEq(rc.sequencerGraceSec(), 1 hours);
        assertEq(rc.gapFreshRounds(), 2);
        (uint256 lp, uint256 ins, uint256 prot) = rc.feeSplitBps();
        assertEq(lp, 6000);
        assertEq(ins, 1000);
        assertEq(prot, 3000);
        assertEq(lp + ins + prot, 10_000);
        assertEq(rc.globalParam(ISableRiskConfig.GlobalParam.LiqFeeBps), 50);
        // Every default is inside its own bounds.
        for (uint256 i = 0; i <= uint256(ISableRiskConfig.GlobalParam.SequencerGraceSec); i++) {
            ISableRiskConfig.GlobalParam p = ISableRiskConfig.GlobalParam(i);
            (uint256 lo, uint256 hi) = rc.globalBounds(p);
            uint256 v = rc.globalParam(p);
            assertTrue(v >= lo && v <= hi);
        }
    }

    function test_setGlobalParam_boundsAndEvents() public {
        for (uint256 i = 0; i <= uint256(ISableRiskConfig.GlobalParam.SequencerGraceSec); i++) {
            ISableRiskConfig.GlobalParam p = ISableRiskConfig.GlobalParam(i);
            (uint256 lo, uint256 hi) = rc.globalBounds(p);
            uint256 old = rc.globalParam(p);
            vm.expectEmit(true, false, false, true, address(rc));
            emit GlobalParamUpdated(p, old, hi);
            vm.prank(gov);
            rc.setGlobalParam(p, hi);
            assertEq(rc.globalParam(p), hi);
            vm.prank(gov);
            rc.setGlobalParam(p, lo);
            assertEq(rc.globalParam(p), lo);
            vm.prank(gov);
            vm.expectPartialRevert(ISableRiskConfig.OutOfBounds.selector);
            rc.setGlobalParam(p, hi + 1);
            if (lo > 0) {
                vm.prank(gov);
                vm.expectPartialRevert(ISableRiskConfig.OutOfBounds.selector);
                rc.setGlobalParam(p, lo - 1);
            }
        }
    }

    function test_specBounds() public view {
        // Section 7.4 examples: maxLeverage <= 50x, mmr >= 0.5%, maxProfitMultiple <= 20, fees <= 100 bps,
        // maxUtilisation <= 90%.
        assertEq(rc.MAX_LEVERAGE_X(), 50);
        assertEq(rc.MIN_MMR_BPS(), 50);
        assertEq(rc.MAX_PROFIT_MULTIPLE(), 20);
        assertEq(rc.MAX_FEE_BPS(), 100);
        assertEq(rc.MAX_UTILISATION_BPS(), 9000);
    }

    function test_onlyGovernor_everySetter() public {
        uint256 id = _addBtc();
        address eve = makeAddr("eve");
        vm.startPrank(eve);
        vm.expectRevert(ISableRiskConfig.NotGovernor.selector);
        rc.setGlobalParam(ISableRiskConfig.GlobalParam.LiqFeeBps, 10);
        vm.expectRevert(ISableRiskConfig.NotGovernor.selector);
        rc.addMarket("X", btcParams(), inverseCfg(feedA, address(0)));
        vm.expectRevert(ISableRiskConfig.NotGovernor.selector);
        rc.setMarketParams(id, btcParams());
        vm.expectRevert(ISableRiskConfig.NotGovernor.selector);
        rc.setOracleConfig(id, inverseCfg(feedA, address(0)));
        vm.expectRevert(ISableRiskConfig.NotGovernor.selector);
        rc.setCloseOnly(id, true);
        vm.stopPrank();
    }

    function test_addMarket_storesAndEmits() public {
        ISableRiskConfig.MarketParams memory p = btcParams();
        ISableRiskConfig.OracleConfig memory c = inverseCfg(feedA, feedB);
        vm.expectEmit(true, true, false, true, address(rc));
        emit MarketAdded(0, "BTC-USD", p, c);
        vm.prank(gov);
        uint256 id = rc.addMarket("BTC-USD", p, c);
        assertEq(id, 0);
        assertEq(rc.marketCount(), 1);
        assertEq(rc.marketName(0), "BTC-USD");
        assertEq(rc.marketIdOf("BTC-USD"), 0);
        assertTrue(rc.isInverse(0));
        assertFalse(rc.isCloseOnly(0));
        assertEq(rc.marketParams(0).mmrBps, 100);
        assertEq(rc.oracleConfig(0).secondaryFeed, feedB);

        vm.prank(gov);
        uint256 id2 = rc.addMarket("NVDA-BTC", stockParams(), linearCfg(feedB, address(0), feedA, address(0), feedC, 1));
        assertEq(id2, 1);
        assertFalse(rc.isInverse(1));
    }

    function test_addMarket_rejectsDuplicateAndEmptyName() public {
        _addBtc();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.DuplicateMarket.selector, bytes32("BTC-USD")));
        rc.addMarket("BTC-USD", btcParams(), inverseCfg(feedA, address(0)));
        vm.prank(gov);
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket(bytes32(0), btcParams(), inverseCfg(feedA, address(0)));
    }

    function test_unknownMarket() public {
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 0));
        rc.marketParams(0);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 3));
        rc.oracleConfig(3);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, type(uint256).max));
        rc.marketIdOf("NOPE");
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 0));
        rc.isCloseOnly(0);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 0));
        rc.marketName(0);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 0));
        rc.isInverse(0);
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 0));
        rc.setCloseOnly(0, true);
    }

    /// Every per-market field: just outside its bounds reverts; the boundary itself is accepted.
    function test_marketParams_everyFieldBounded() public {
        uint256 id = _addBtc();
        for (uint256 f = 0; f < 15; f++) {
            (uint256 lo, uint256 hi) = _fieldBounds(f);
            ISableRiskConfig.MarketParams memory p = _safeBase();
            _setField(p, f, hi + 1);
            vm.prank(gov);
            vm.expectPartialRevert(ISableRiskConfig.OutOfBounds.selector);
            rc.setMarketParams(id, p);
            if (lo > 0) {
                _setField(p, f, lo - 1);
                vm.prank(gov);
                vm.expectPartialRevert(ISableRiskConfig.OutOfBounds.selector);
                rc.setMarketParams(id, p);
            }
            _setField(p, f, lo);
            vm.prank(gov);
            rc.setMarketParams(id, p);
            assertEq(_getField(rc.marketParams(id), f), lo);
        }
    }

    function test_marketParams_inconsistentLeverageVsMaintenance() public {
        uint256 id = _addBtc();
        ISableRiskConfig.MarketParams memory p = btcParams();
        p.maxLeverageX = 50;
        p.mmrBps = 200; // 50 * (200 + 6) >= 10,000
        vm.prank(gov);
        vm.expectRevert(ISableRiskConfig.InconsistentParams.selector);
        rc.setMarketParams(id, p);
        p.mmrBps = 193; // 50 * 199 = 9,950 < 10,000
        vm.prank(gov);
        rc.setMarketParams(id, p);
    }

    function test_setMarketParams_emitsOldNew() public {
        uint256 id = _addBtc();
        ISableRiskConfig.MarketParams memory oldP = btcParams();
        ISableRiskConfig.MarketParams memory newP = btcParams();
        newP.feeBps = 8;
        vm.expectEmit(true, false, false, true, address(rc));
        emit MarketParamsUpdated(id, oldP, newP);
        vm.prank(gov);
        rc.setMarketParams(id, newP);
        assertEq(rc.marketParams(id).feeBps, 8);
    }

    function test_oracleConfig_validation() public {
        vm.startPrank(gov);
        // primary required
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("A", btcParams(), inverseCfg(address(0), address(0)));
        // inverse may not carry btc feeds / stock token / multiplier
        ISableRiskConfig.OracleConfig memory c = inverseCfg(feedA, address(0));
        c.btcFeed = feedB;
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("A", btcParams(), c);
        c = inverseCfg(feedA, address(0));
        c.btcSecondaryFeed = feedB;
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("A", btcParams(), c);
        c = inverseCfg(feedA, address(0));
        c.stockToken = feedB;
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("A", btcParams(), c);
        c = inverseCfg(feedA, address(0));
        c.multiplierMode = ISableRiskConfig.MultiplierMode.Divide;
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("A", btcParams(), c);
        // linear needs a BTC feed; multiplier mode needs a token
        c = linearCfg(feedA, address(0), address(0), address(0), address(0), 0);
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("B", stockParams(), c);
        c = linearCfg(feedA, address(0), feedB, address(0), address(0), 0);
        c.multiplierMode = ISableRiskConfig.MultiplierMode.Multiply;
        vm.expectRevert(ISableRiskConfig.InvalidOracleConfig.selector);
        rc.addMarket("B", stockParams(), c);
        vm.stopPrank();
    }

    function test_setOracleConfig_emitsAndKindImmutable() public {
        uint256 id = _addBtc();
        ISableRiskConfig.OracleConfig memory oldC = inverseCfg(feedA, address(0));
        ISableRiskConfig.OracleConfig memory newC = inverseCfg(feedB, feedC);
        vm.expectEmit(true, false, false, true, address(rc));
        emit OracleConfigUpdated(id, oldC, newC);
        vm.prank(gov);
        rc.setOracleConfig(id, newC);
        assertEq(rc.oracleConfig(id).primaryFeed, feedB);
        vm.prank(gov);
        vm.expectRevert(ISableRiskConfig.KindImmutable.selector);
        rc.setOracleConfig(id, linearCfg(feedA, address(0), feedB, address(0), address(0), 0));
    }

    function test_setCloseOnly_emitsOldNew() public {
        uint256 id = _addBtc();
        vm.expectEmit(true, false, false, true, address(rc));
        emit CloseOnlySet(id, false, true);
        vm.prank(gov);
        rc.setCloseOnly(id, true);
        assertTrue(rc.isCloseOnly(id));
        vm.expectEmit(true, false, false, true, address(rc));
        emit CloseOnlySet(id, true, false);
        vm.prank(gov);
        rc.setCloseOnly(id, false);
        assertFalse(rc.isCloseOnly(id));
    }

    // ------------------------------------------------------------------ field helpers

    /// @dev Base with low leverage so single-field changes never trip the cross-field check.
    function _safeBase() internal pure returns (ISableRiskConfig.MarketParams memory p) {
        p = btcParams();
        p.maxLeverageX = 1;
    }

    function _fieldBounds(uint256 f) internal view returns (uint256, uint256) {
        if (f == 0) return (rc.MIN_FEE_BPS(), rc.MAX_FEE_BPS());
        if (f == 1) return (rc.MIN_LEVERAGE_X(), rc.MAX_LEVERAGE_X());
        if (f == 2) return (rc.MIN_MMR_BPS(), rc.MAX_MMR_BPS());
        if (f == 3) return (rc.MIN_DEVIATION_BPS(), rc.MAX_DEVIATION_BPS());
        if (f == 4) return (rc.MIN_MOVE_BPS(), rc.MAX_MOVE_BPS());
        if (f == 5) return (rc.MIN_CLOSE_STALENESS(), rc.MAX_CLOSE_STALENESS());
        if (f == 6 || f == 7) return (rc.MIN_HEARTBEAT(), rc.MAX_HEARTBEAT());
        if (f == 8) return (0, rc.MAX_GRACE());
        if (f == 9) return (rc.MIN_GAP_BAND_BPS(), rc.MAX_GAP_BAND_BPS());
        if (f == 10) return (1, type(uint96).max);
        if (f == 11 || f == 12) return (0, type(uint96).max);
        return (1, type(uint96).max); // minSize, perBlockNotionalCapSats
    }

    function _setField(ISableRiskConfig.MarketParams memory p, uint256 f, uint256 v) internal pure {
        if (f == 0) p.feeBps = v;
        else if (f == 1) p.maxLeverageX = v;
        else if (f == 2) p.mmrBps = v;
        else if (f == 3) p.maxDeviationBps = v;
        else if (f == 4) p.maxMoveBps = v;
        else if (f == 5) p.maxCloseStalenessSec = v;
        else if (f == 6) p.heartbeatSec = v;
        else if (f == 7) p.btcHeartbeatSec = v;
        else if (f == 8) p.graceSec = v;
        else if (f == 9) p.gapBandBps = v;
        else if (f == 10) p.skewScale = v;
        else if (f == 11) p.oiCapLong = v;
        else if (f == 12) p.oiCapShort = v;
        else if (f == 13) p.minSize = v;
        else p.perBlockNotionalCapSats = v;
    }

    function _getField(ISableRiskConfig.MarketParams memory p, uint256 f) internal pure returns (uint256) {
        if (f == 0) return p.feeBps;
        if (f == 1) return p.maxLeverageX;
        if (f == 2) return p.mmrBps;
        if (f == 3) return p.maxDeviationBps;
        if (f == 4) return p.maxMoveBps;
        if (f == 5) return p.maxCloseStalenessSec;
        if (f == 6) return p.heartbeatSec;
        if (f == 7) return p.btcHeartbeatSec;
        if (f == 8) return p.graceSec;
        if (f == 9) return p.gapBandBps;
        if (f == 10) return p.skewScale;
        if (f == 11) return p.oiCapLong;
        if (f == 12) return p.oiCapShort;
        if (f == 13) return p.minSize;
        return p.perBlockNotionalCapSats;
    }
}
