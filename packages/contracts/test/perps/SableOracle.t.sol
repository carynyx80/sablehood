// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsFixtures} from "./PerpsFixtures.sol";
import {MockAggregator, MockUiToken} from "./mocks/MockAggregator.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {IAggregatorV3} from "../../src/perps/interfaces/IAggregatorV3.sol";

contract SableOracleTest is PerpsFixtures {
    // Monday 2026-12-14 00:00:00 UTC.
    uint256 internal constant MONDAY = 1_797_206_400;
    uint256 internal constant OPEN = 14 hours + 30 minutes; // 14:30 UTC
    uint256 internal constant CLOSE = 21 hours; // 21:00 UTC

    SableRiskConfig internal rc;
    SableOracle internal oracle;
    MockAggregator internal seq;
    MockAggregator internal btc;
    MockAggregator internal btc2;
    MockAggregator internal stk;
    MockAggregator internal stk2;
    MockUiToken internal token;
    address internal gov = makeAddr("governor");

    uint256 internal constant BTC_ID = 0;
    uint256 internal constant STK_ID = 1;

    event PriceAccepted(uint256 indexed marketId, uint80 roundId, uint256 price, uint256 updatedAt);
    event OracleDivergence(
        uint256 indexed marketId, uint256 primaryPrice, uint256 secondaryPrice, uint256 deviationBps
    );
    event OracleDivergenceCleared(uint256 indexed marketId);
    event CircuitBreakerTripped(uint256 indexed marketId, uint256 fromPrice, uint256 toPrice, uint256 moveBps);
    event CircuitBreakerCleared(uint256 indexed marketId, bool byGovernor);
    event GapDetected(uint256 indexed marketId, uint256 lastClose, uint256 openPrice, uint256 moveBps);
    event GapCleared(uint256 indexed marketId);
    event CorporateActionDetected(uint256 indexed marketId, uint256 oldMultiplier, uint256 newMultiplier);
    event CorporateActionConfirmed(uint256 indexed marketId, uint256 multiplier);
    event MarketStatusChanged(
        uint256 indexed marketId,
        ISableOracle.MarketStatus oldStatus,
        ISableOracle.MarketStatus newStatus,
        uint256 reasons
    );
    event HolidaySet(uint256 indexed calendarId, uint256 indexed day, bool closed);

    function setUp() public {
        vm.warp(MONDAY + 15 hours); // Monday 15:00 UTC, inside the session
        rc = new SableRiskConfig(gov);
        seq = new MockAggregator(0);
        seq.setRaw(1, 0, MONDAY - 30 days, MONDAY - 30 days, 1); // up for a month
        oracle = new SableOracle(rc, IAggregatorV3(address(seq)));
        btc = new MockAggregator(8);
        btc2 = new MockAggregator(8);
        stk = new MockAggregator(8);
        stk2 = new MockAggregator(8);
        token = new MockUiToken();
        btc.push(100_000e8);
        btc2.push(100_000e8);
        stk.push(500e8);
        stk2.push(500e8);

        vm.startPrank(gov);
        rc.addMarket("BTC-USD", btcParams(), inverseCfg(address(btc), address(btc2)));
        rc.addMarket(
            "NVDA-BTC",
            stockParams(),
            linearCfg(address(stk), address(stk2), address(btc), address(0), address(token), 1)
        );
        ISableOracle.Session[] memory ss = new ISableOracle.Session[](5);
        for (uint256 d = 0; d < 5; d++) {
            ss[d] = ISableOracle.Session(uint32(d * 1 days + OPEN), uint32(d * 1 days + CLOSE));
        }
        oracle.setCalendar(1, ss);
        vm.stopPrank();
    }

    function _status(uint256 id) internal view returns (ISableOracle.MarketStatus) {
        return oracle.getPrice(id).status;
    }

    function _has(uint256 id, uint256 reason) internal view returns (bool) {
        return oracle.getPrice(id).reasons & reason != 0;
    }

    // ------------------------------------------------------------------ normalisation

    function test_inversePrice_normalised() public {
        ISableOracle.PriceData memory pd = oracle.updatePrice(BTC_ID);
        assertEq(pd.price, 100_000e18);
        assertEq(pd.updatedAt, block.timestamp);
        assertEq(pd.roundId, 1);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
        assertEq(pd.reasons, 0);
        assertFalse(pd.singleSource);
        assertTrue(pd.liquidationsAllowed);
    }

    function test_linearPrice_normalised_allMultiplierModes() public {
        // $500 / $100,000 = 0.005 BTC = 500,000 sats per token -> 5e5 * 1e18.
        assertEq(oracle.getPrice(STK_ID).price, 500_000e18);
        // Multiply mode with multiplier 2.0 (feed per share, token = 2 shares).
        token.setMultiplier(2e18);
        vm.prank(gov);
        oracle.confirmCorporateAction(STK_ID);
        assertEq(oracle.getPrice(STK_ID).price, 1_000_000e18);
        // Divide mode.
        ISableRiskConfig.OracleConfig memory c = rc.oracleConfig(STK_ID);
        c.multiplierMode = ISableRiskConfig.MultiplierMode.Divide;
        vm.prank(gov);
        rc.setOracleConfig(STK_ID, c);
        assertEq(oracle.getPrice(STK_ID).price, 250_000e18);
        // None mode ignores the multiplier.
        c.multiplierMode = ISableRiskConfig.MultiplierMode.None;
        vm.prank(gov);
        rc.setOracleConfig(STK_ID, c);
        assertEq(oracle.getPrice(STK_ID).price, 500_000e18);
    }

    function test_linearPrice_mixedDecimals() public {
        stk.setDecimals(18);
        stk.push(500e18);
        stk2.setDecimals(18);
        stk2.push(500e18);
        assertEq(oracle.getPrice(STK_ID).price, 500_000e18);
    }

    function test_singleSource_flag() public {
        ISableRiskConfig.OracleConfig memory c = inverseCfg(address(btc), address(0));
        vm.prank(gov);
        rc.setOracleConfig(BTC_ID, c);
        assertTrue(oracle.isSingleSource(BTC_ID));
        ISableOracle.PriceData memory pd = oracle.getPrice(BTC_ID);
        assertTrue(pd.singleSource);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
        assertFalse(oracle.isSingleSource(STK_ID));
    }

    // ------------------------------------------------------------------ adversarial feed values

    function test_invalidAnswers_fallBackToLastPrice() public {
        oracle.updatePrice(BTC_ID); // accept 100k
        int256[3] memory bad = [int256(0), int256(-1), int256(uint256(type(uint96).max) + 1)];
        for (uint256 i = 0; i < bad.length; i++) {
            btc.push(bad[i]);
            ISableOracle.PriceData memory pd = oracle.updatePrice(BTC_ID);
            assertEq(pd.price, 100_000e18, "last good price kept");
            assertTrue(pd.reasons & oracle.REASON_INVALID() != 0);
            assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        }
    }

    function test_answeredInRoundBelowRoundId_invalid() public {
        oracle.updatePrice(BTC_ID);
        btc.setRaw(5, 101_000e8, block.timestamp, block.timestamp, 4);
        assertTrue(_has(BTC_ID, oracle.REASON_INVALID()));
        assertEq(oracle.getPrice(BTC_ID).price, 100_000e18);
    }

    function test_futureOrZeroUpdatedAt_invalid() public {
        oracle.updatePrice(BTC_ID);
        btc.setRaw(5, 101_000e8, block.timestamp, block.timestamp + 1, 5);
        assertTrue(_has(BTC_ID, oracle.REASON_INVALID()));
        btc.setRaw(6, 101_000e8, 0, 0, 6);
        assertTrue(_has(BTC_ID, oracle.REASON_INVALID()));
    }

    function test_revertingFeedAndBadDecimals_invalid() public {
        oracle.updatePrice(BTC_ID);
        btc.setReverts(true);
        assertTrue(_has(BTC_ID, oracle.REASON_INVALID()));
        btc.setReverts(false);
        btc.setDecimals(19);
        assertTrue(_has(BTC_ID, oracle.REASON_INVALID()));
    }

    function test_noPriceEver_frozen() public {
        MockAggregator f = new MockAggregator(8);
        vm.prank(gov);
        uint256 id = rc.addMarket("ETH-USD", btcParams(), inverseCfg(address(f), address(0)));
        ISableOracle.PriceData memory pd = oracle.updatePrice(id);
        assertEq(pd.price, 0);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Frozen));
        assertTrue(pd.reasons & oracle.REASON_NO_PRICE() != 0);
        assertFalse(pd.liquidationsAllowed);
    }

    function test_hugeLinearQuotient_invalidNotRevert() public {
        btc.push(1); // 1e-8 USD per BTC: linear price explodes past 2^96
        ISableOracle.PriceData memory pd = oracle.updatePrice(STK_ID);
        assertTrue(pd.reasons & oracle.REASON_INVALID() != 0);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Frozen)); // no last price yet
        // 512-bit overflow path: x*y > 2^256 with a small denominator -> invalid, never a revert.
        stk.push(int256(uint256(type(uint96).max)));
        token.setMultiplier(type(uint96).max);
        pd = oracle.updatePrice(STK_ID);
        assertTrue(pd.reasons & oracle.REASON_INVALID() != 0);
        assertEq(pd.price, 0);
    }

    // ------------------------------------------------------------------ staleness

    function test_staleThenFrozen() public {
        oracle.updatePrice(BTC_ID);
        ISableRiskConfig.MarketParams memory p = btcParams();
        uint256 t0 = block.timestamp;
        vm.warp(t0 + p.heartbeatSec + p.graceSec);
        btc2.push(100_000e8);
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.Open), "at threshold: fresh");
        vm.warp(t0 + p.heartbeatSec + p.graceSec + 1);
        btc2.push(100_000e8);
        assertTrue(_has(BTC_ID, oracle.REASON_STALE()));
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(oracle.getPrice(BTC_ID).liquidationsAllowed);
        vm.warp(t0 + p.heartbeatSec + p.graceSec + p.maxCloseStalenessSec + 1);
        btc2.push(100_000e8);
        assertTrue(_has(BTC_ID, oracle.REASON_FROZEN_STALE()));
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.Frozen));
        assertFalse(oracle.getPrice(BTC_ID).liquidationsAllowed);
    }

    function test_linear_staleBtcFeedAlone() public {
        vm.warp(block.timestamp + btcParams().btcHeartbeatSec + btcParams().graceSec + 10);
        stk.push(500e8);
        stk2.push(500e8);
        assertTrue(_has(STK_ID, oracle.REASON_STALE()));
    }

    function test_invalidPrimary_staleAgainstLastAccepted() public {
        oracle.updatePrice(BTC_ID);
        btc.setReverts(true);
        ISableRiskConfig.MarketParams memory p = btcParams();
        vm.warp(block.timestamp + p.heartbeatSec + p.graceSec + p.maxCloseStalenessSec + 1);
        assertTrue(_has(BTC_ID, oracle.REASON_FROZEN_STALE()));
    }

    // ------------------------------------------------------------------ divergence

    function test_divergence_closeOnlyAndEvents() public {
        oracle.updatePrice(BTC_ID);
        btc2.push(98_000e8); // 2% below primary; bound 100 bps
        vm.expectEmit(true, false, false, true, address(oracle));
        emit OracleDivergence(BTC_ID, 100_000e18, 98_000e18, 200);
        ISableOracle.PriceData memory pd = oracle.updatePrice(BTC_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_DIVERGENCE() != 0);
        assertEq(pd.price, 100_000e18, "primary price is used");
        // No duplicate event while still diverged.
        vm.recordLogs();
        oracle.updatePrice(BTC_ID);
        assertEq(vm.getRecordedLogs().length, 0);
        // Back within the band (exactly 100 bps is allowed).
        btc2.push(99_000e8);
        vm.expectEmit(true, false, false, false, address(oracle));
        emit OracleDivergenceCleared(BTC_ID);
        pd = oracle.updatePrice(BTC_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
    }

    function test_secondaryUnavailable_closeOnly() public {
        btc2.setReverts(true);
        assertTrue(_has(BTC_ID, oracle.REASON_SECONDARY_UNAVAILABLE()));
        btc2.setReverts(false);
        vm.warp(block.timestamp + 2 hours);
        btc.push(100_000e8);
        assertTrue(_has(BTC_ID, oracle.REASON_SECONDARY_UNAVAILABLE()), "stale secondary");
    }

    // ------------------------------------------------------------------ sequencer

    function test_sequencerDown_frozen_thenGrace() public {
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2);
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.Frozen));
        assertTrue(_has(BTC_ID, oracle.REASON_SEQUENCER_DOWN()));
        vm.warp(block.timestamp + 600);
        btc.push(100_000e8);
        btc2.push(100_000e8);
        seq.setRaw(3, 0, block.timestamp, block.timestamp, 3); // back up now
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(_has(BTC_ID, oracle.REASON_SEQUENCER_GRACE()));
        vm.warp(block.timestamp + rc.sequencerGraceSec());
        btc.push(100_000e8);
        btc2.push(100_000e8);
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.Open));
    }

    function test_sequencerFeedReverting_treatedAsDown() public {
        seq.setReverts(true);
        assertTrue(_has(BTC_ID, oracle.REASON_SEQUENCER_DOWN()));
        seq.setReverts(false);
        seq.setRaw(4, 0, 0, 0, 4); // startedAt == 0: invalid round
        assertTrue(_has(BTC_ID, oracle.REASON_SEQUENCER_DOWN()));
    }

    function test_noSequencerFeed_noReason() public {
        SableOracle o2 = new SableOracle(rc, IAggregatorV3(address(0)));
        assertEq(o2.getPrice(BTC_ID).reasons, 0);
    }

    // ------------------------------------------------------------------ market hours (weekend)

    function test_marketHours_overSimulatedWeekend() public {
        // Monday 15:00: open.
        oracle.updatePrice(STK_ID);
        assertEq(uint256(_status(STK_ID)), uint256(ISableOracle.MarketStatus.Open));
        // Friday 20:59: still open.
        uint256 friday = MONDAY + 4 days;
        vm.warp(friday + CLOSE - 60);
        stk.push(510e8);
        stk2.push(510e8);
        btc.push(100_000e8);
        oracle.updatePrice(STK_ID);
        assertEq(uint256(_status(STK_ID)), uint256(ISableOracle.MarketStatus.Open));
        // Friday 21:00: closed -> close-only; price still fresh, liquidations allowed.
        vm.warp(friday + CLOSE);
        ISableOracle.PriceData memory pd = oracle.updatePrice(STK_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_MARKET_CLOSED() != 0);
        assertTrue(pd.liquidationsAllowed);
        // Saturday 23:00: the stock feed stopped Friday 20:59, now older than heartbeat (24 h) + grace ->
        // stale: close-only and liquidations paused (V15 rule).
        vm.warp(MONDAY + 5 days + 23 hours);
        btc.push(100_000e8);
        pd = oracle.updatePrice(STK_ID);
        assertTrue(pd.reasons & oracle.REASON_MARKET_CLOSED() != 0);
        assertTrue(pd.reasons & oracle.REASON_STALE() != 0);
        assertFalse(pd.liquidationsAllowed);
        // Sunday: beyond heartbeat + grace + maxCloseStaleness -> frozen.
        vm.warp(MONDAY + 6 days + 12 hours);
        btc.push(100_000e8);
        assertEq(uint256(_status(STK_ID)), uint256(ISableOracle.MarketStatus.Frozen));
        // Next Monday 14:30: session opens with a fresh round inside the gap band -> open.
        vm.warp(MONDAY + 7 days + OPEN);
        stk.push(512e8);
        stk2.push(512e8);
        btc.push(100_000e8);
        pd = oracle.updatePrice(STK_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
        assertTrue(oracle.isSessionOpen(1, block.timestamp));
        assertFalse(oracle.isSessionOpen(1, MONDAY + 5 days + 15 hours));
        assertTrue(oracle.isSessionOpen(0, MONDAY + 5 days)); // calendar 0 = 24/7
    }

    function test_sessionOpenGap_needsTwoFreshRounds() public {
        oracle.updatePrice(STK_ID); // Monday 15:00 at 500
        vm.warp(MONDAY + CLOSE - 1); // last round before close at 500
        stk.push(500e8);
        stk2.push(500e8);
        btc.push(100_000e8);
        oracle.updatePrice(STK_ID);
        // Tuesday open at +6% (band 300 bps, breaker 2000 bps).
        vm.warp(MONDAY + 1 days + OPEN + 5);
        stk.push(530e8);
        stk2.push(530e8);
        btc.push(100_000e8);
        vm.expectEmit(true, false, false, true, address(oracle));
        emit GapDetected(STK_ID, 500_000e18, 530_000e18, 600);
        ISableOracle.PriceData memory pd = oracle.updatePrice(STK_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_GAP_PENDING() != 0);
        // A round outside the band resets the count.
        vm.warp(block.timestamp + 60);
        stk.push(560e8);
        stk2.push(560e8);
        oracle.updatePrice(STK_ID);
        assertEq(oracle.state(STK_ID).confirmations, 0);
        // Two consecutive rounds within the band clear it.
        vm.warp(block.timestamp + 60);
        stk.push(561e8);
        stk2.push(561e8);
        oracle.updatePrice(STK_ID);
        assertTrue(_has(STK_ID, oracle.REASON_GAP_PENDING()));
        vm.warp(block.timestamp + 60);
        stk.push(562e8);
        stk2.push(562e8);
        vm.expectEmit(true, false, false, false, address(oracle));
        emit GapCleared(STK_ID);
        pd = oracle.updatePrice(STK_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
    }

    function test_holiday_closesSession() public {
        uint256 tuesday = MONDAY + 1 days;
        vm.expectEmit(true, true, false, true, address(oracle));
        emit HolidaySet(1, tuesday / 1 days, true);
        vm.prank(gov);
        oracle.setHoliday(1, tuesday / 1 days, true);
        assertFalse(oracle.isSessionOpen(1, tuesday + 15 hours));
        assertTrue(oracle.isSessionOpen(1, MONDAY + 15 hours));
        vm.prank(gov);
        oracle.setHoliday(1, tuesday / 1 days, false);
        assertTrue(oracle.isSessionOpen(1, tuesday + 15 hours));
    }

    function test_calendar_validationAndAccess() public {
        ISableOracle.Session[] memory ss = new ISableOracle.Session[](2);
        ss[0] = ISableOracle.Session(100, 200);
        ss[1] = ISableOracle.Session(150, 300); // overlaps
        vm.startPrank(gov);
        vm.expectRevert(ISableOracle.InvalidCalendar.selector);
        oracle.setCalendar(2, ss);
        ss[1] = ISableOracle.Session(300, 300); // empty
        vm.expectRevert(ISableOracle.InvalidCalendar.selector);
        oracle.setCalendar(2, ss);
        ss[1] = ISableOracle.Session(300, uint32(7 days + 1)); // past week end
        vm.expectRevert(ISableOracle.InvalidCalendar.selector);
        oracle.setCalendar(2, ss);
        ss[1] = ISableOracle.Session(300, 400);
        vm.expectRevert(ISableOracle.InvalidCalendar.selector);
        oracle.setCalendar(0, ss);
        vm.expectRevert(ISableOracle.InvalidCalendar.selector);
        oracle.setHoliday(0, 1, true);
        oracle.setCalendar(2, ss);
        vm.stopPrank();
        assertEq(oracle.sessions(2).length, 2);
        vm.expectRevert(ISableOracle.NotGovernor.selector);
        oracle.setCalendar(2, ss);
        vm.expectRevert(ISableOracle.NotGovernor.selector);
        oracle.setHoliday(2, 1, true);
        vm.expectRevert(ISableOracle.NotGovernor.selector);
        oracle.clearCircuitBreaker(BTC_ID);
        vm.expectRevert(ISableOracle.NotGovernor.selector);
        oracle.confirmCorporateAction(STK_ID);
    }

    // ------------------------------------------------------------------ circuit breaker

    function test_circuitBreaker_tripsAndClearsAfterFreshRounds() public {
        oracle.updatePrice(BTC_ID);
        btc.push(115_000e8);
        btc2.push(115_000e8);
        // The view already shows the breaker before anyone pokes.
        assertTrue(_has(BTC_ID, oracle.REASON_CIRCUIT_BREAKER()));
        vm.expectEmit(true, false, false, true, address(oracle));
        emit CircuitBreakerTripped(BTC_ID, 100_000e18, 115_000e18, 1500);
        ISableOracle.PriceData memory pd = oracle.updatePrice(BTC_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertEq(pd.price, 115_000e18);
        btc.push(115_500e8);
        btc2.push(115_500e8);
        oracle.updatePrice(BTC_ID);
        assertTrue(_has(BTC_ID, oracle.REASON_CIRCUIT_BREAKER()));
        btc.push(115_400e8);
        btc2.push(115_400e8);
        vm.expectEmit(true, false, false, true, address(oracle));
        emit CircuitBreakerCleared(BTC_ID, false);
        pd = oracle.updatePrice(BTC_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.Open));
    }

    function test_circuitBreaker_exactBoundaryAndGovernorClear() public {
        oracle.updatePrice(BTC_ID);
        btc.push(110_000e8); // exactly 1000 bps: allowed
        btc2.push(110_000e8);
        oracle.updatePrice(BTC_ID);
        assertFalse(_has(BTC_ID, oracle.REASON_CIRCUIT_BREAKER()));
        btc.push(85_000e8); // -22.7%
        btc2.push(85_000e8);
        oracle.updatePrice(BTC_ID);
        assertTrue(_has(BTC_ID, oracle.REASON_CIRCUIT_BREAKER()));
        vm.expectEmit(true, false, false, true, address(oracle));
        emit CircuitBreakerCleared(BTC_ID, true);
        vm.prank(gov);
        oracle.clearCircuitBreaker(BTC_ID);
        assertEq(uint256(_status(BTC_ID)), uint256(ISableOracle.MarketStatus.Open));
        vm.prank(gov);
        vm.expectRevert(ISableOracle.NoPendingAction.selector);
        oracle.clearCircuitBreaker(BTC_ID);
    }

    function test_getPriceMatchesUpdatePrice() public {
        oracle.updatePrice(BTC_ID);
        btc.push(120_000e8);
        btc2.push(120_000e8);
        ISableOracle.PriceData memory viewPd = oracle.getPrice(BTC_ID);
        ISableOracle.PriceData memory updPd = oracle.updatePrice(BTC_ID);
        assertEq(keccak256(abi.encode(viewPd)), keccak256(abi.encode(updPd)));
    }

    // ------------------------------------------------------------------ corporate action

    function test_corporateAction_closeOnlyUntilConfirmed() public {
        oracle.updatePrice(STK_ID); // snapshot 1e18
        assertEq(oracle.state(STK_ID).multiplierSnapshot, 1e18);
        token.setMultiplier(3e18); // 3-for-1 split
        vm.expectEmit(true, false, false, true, address(oracle));
        emit CorporateActionDetected(STK_ID, 1e18, 3e18);
        ISableOracle.PriceData memory pd = oracle.updatePrice(STK_ID);
        assertEq(uint256(pd.status), uint256(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_CORPORATE_ACTION() != 0);
        vm.expectEmit(true, false, false, true, address(oracle));
        emit CorporateActionConfirmed(STK_ID, 3e18);
        vm.prank(gov);
        oracle.confirmCorporateAction(STK_ID);
        assertEq(uint256(_status(STK_ID)), uint256(ISableOracle.MarketStatus.Open));
        assertEq(oracle.getPrice(STK_ID).price, 1_500_000e18);
    }

    function test_corporateAction_unreadableMultiplier() public {
        token.setReverts(true);
        ISableOracle.PriceData memory pd = oracle.getPrice(STK_ID);
        assertTrue(pd.reasons & oracle.REASON_CORPORATE_ACTION() != 0);
        assertTrue(pd.reasons & oracle.REASON_INVALID() != 0, "multiply mode cannot price without it");
        vm.prank(gov);
        vm.expectRevert(ISableOracle.NoPendingAction.selector);
        oracle.confirmCorporateAction(STK_ID);
        vm.prank(gov);
        vm.expectRevert(ISableOracle.NoPendingAction.selector);
        oracle.confirmCorporateAction(BTC_ID); // no stock token
    }

    // ------------------------------------------------------------------ config close-only + status event

    function test_configCloseOnly_andStatusEvent() public {
        oracle.updatePrice(BTC_ID);
        vm.prank(gov);
        rc.setCloseOnly(BTC_ID, true);
        uint256 r = oracle.REASON_CONFIG_CLOSE_ONLY();
        vm.expectEmit(true, false, false, true, address(oracle));
        emit MarketStatusChanged(BTC_ID, ISableOracle.MarketStatus.Open, ISableOracle.MarketStatus.CloseOnly, r);
        oracle.updatePrice(BTC_ID);
    }

    // ------------------------------------------------------------------ two-step execution timing

    function test_executionCheck() public {
        uint256 requestTime = block.timestamp;
        (ISableOracle.ExecutionCheck chk,) = oracle.executionCheck(BTC_ID, requestTime);
        assertEq(uint256(chk), uint256(ISableOracle.ExecutionCheck.NotYetFresh), "same block must fail");
        vm.warp(requestTime + 30);
        (chk,) = oracle.executionCheck(BTC_ID, requestTime);
        assertEq(uint256(chk), uint256(ISableOracle.ExecutionCheck.NotYetFresh), "older round must fail");
        btc.push(100_100e8);
        btc2.push(100_100e8);
        ISableOracle.PriceData memory pd;
        (chk, pd) = oracle.executionCheck(BTC_ID, requestTime);
        assertEq(uint256(chk), uint256(ISableOracle.ExecutionCheck.Ok));
        assertEq(pd.updatedAt, requestTime + 30);
        // Round after the deadline: expired.
        vm.warp(requestTime + rc.maxExecutionDelaySec() + 1);
        btc.push(100_200e8);
        btc2.push(100_200e8);
        (chk,) = oracle.executionCheck(BTC_ID, requestTime);
        assertEq(uint256(chk), uint256(ISableOracle.ExecutionCheck.Expired));
        // No fresh round and deadline passed: expired.
        uint256 req2 = block.timestamp;
        vm.warp(req2 + rc.maxExecutionDelaySec() + 1);
        (chk,) = oracle.executionCheck(BTC_ID, req2);
        assertEq(uint256(chk), uint256(ISableOracle.ExecutionCheck.Expired));
    }

    function test_priceAcceptedOncePerRound() public {
        vm.expectEmit(true, false, false, true, address(oracle));
        emit PriceAccepted(BTC_ID, 1, 100_000e18, block.timestamp);
        oracle.updatePrice(BTC_ID);
        vm.recordLogs();
        oracle.updatePrice(BTC_ID);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_constructor_zeroConfig() public {
        vm.expectRevert(ISableOracle.ZeroAddress.selector);
        new SableOracle(SableRiskConfig(address(0)), IAggregatorV3(address(0)));
    }
}
