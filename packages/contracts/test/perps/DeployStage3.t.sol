// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsFixtures} from "./PerpsFixtures.sol";
import {MockAggregator, MockUiToken} from "./mocks/MockAggregator.sol";
import {DeployStage3} from "../../script/DeployStage3.s.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";

/// @notice DeployStage3: wiring, market listing by a broadcasting governor, governor-call output otherwise, and
///         refusal of markets with zero / code-less feeds. Feeds here are test-only mock aggregators.
contract DeployStage3Test is PerpsFixtures {
    DeployStage3 internal script;
    address internal sats;
    address internal wots;
    MockAggregator internal seq;
    MockAggregator internal btc;
    MockAggregator internal btc2;
    MockAggregator internal stk;
    MockAggregator internal stk2;
    MockUiToken internal token;
    address internal governor = makeAddr("governor");
    address internal recipient = makeAddr("recipient");

    function setUp() public {
        vm.warp(1_797_206_400 + 15 hours);
        script = new DeployStage3();
        sats = address(new SableSats("Sable Sats", "sbSATS", address(this)));
        wots = address(new WotsVerifier());
        seq = new MockAggregator(0);
        btc = new MockAggregator(8);
        btc2 = new MockAggregator(8);
        stk = new MockAggregator(8);
        stk2 = new MockAggregator(8);
        token = new MockUiToken();
        btc.push(100_000e8);
        btc2.push(100_000e8);
        stk.push(500e8);
        stk2.push(500e8);
    }

    function _cfg(address gov) internal view returns (DeployStage3.Config memory c) {
        c.sats = sats;
        c.wotsVerifier = wots;
        c.sequencerFeed = address(seq);
        c.governor = gov;
        c.feeRecipient = recipient;
        c.minExecutionFee = 100;
        c.lpName = "LP";
        c.lpSymbol = "sLP";
        c.markets = new DeployStage3.Market[](2);
        c.markets[0] = DeployStage3.Market("BTC-USD", btcParams(), inverseCfg(address(btc), address(btc2)), false);
        c.markets[1] = DeployStage3.Market(
            "NVDA-BTC",
            stockParams(),
            linearCfg(address(stk), address(stk2), address(btc), address(0), address(token), 1),
            false
        );
        c.calendars = new DeployStage3.Calendar[](1);
        c.calendars[0].id = 1;
        c.calendars[0].sessions = new ISableOracle.Session[](1);
        c.calendars[0].sessions[0] = ISableOracle.Session(52_200, 75_600);
    }

    function test_deploy_governorBroadcasterListsMarkets() public {
        DeployStage3.Deployed memory d = script.deploy(_cfg(DEFAULT_SENDER));
        assertTrue(d.marketsListed);
        SablePerps perps = SablePerps(d.perps);
        assertEq(address(perps.sats()), sats);
        assertEq(address(perps.verifier()), wots);
        assertEq(perps.minExecutionFee(), 100);
        assertEq(SablePool(d.pool).perps(), d.perps);
        assertEq(SableRiskConfig(d.riskConfig).governor(), DEFAULT_SENDER);
        assertEq(SableRiskConfig(d.riskConfig).marketCount(), 2);
        assertEq(SableRiskConfig(d.riskConfig).marketName(1), bytes32("NVDA-BTC"));
        assertEq(SableOracle(d.oracle).sessions(1).length, 1);
        assertEq(SableOracle(d.oracle).getPrice(0).price, 100_000e18);
    }

    function test_deploy_otherGovernor_onlyValidates() public {
        DeployStage3.Config memory c = _cfg(governor);
        DeployStage3.Deployed memory d = script.deploy(c);
        assertFalse(d.marketsListed);
        assertEq(SableRiskConfig(d.riskConfig).marketCount(), 0);
        // the recorded governor calls list the markets exactly as validated
        vm.startPrank(governor);
        SableOracle(d.oracle).setCalendar(1, c.calendars[0].sessions);
        for (uint256 i = 0; i < 2; i++) {
            SableRiskConfig(d.riskConfig)
                .addMarket(bytes32(bytes(c.markets[i].name)), c.markets[i].params, c.markets[i].oracle);
        }
        vm.stopPrank();
        assertEq(SableRiskConfig(d.riskConfig).marketCount(), 2);
    }

    function test_deploy_refusesZeroOrCodelessFeeds() public {
        DeployStage3.Config memory c = _cfg(governor);
        c.markets[0].oracle.primaryFeed = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.BadMarket.selector, 0, "zero primary feed"));
        script.deploy(c);

        c = _cfg(governor);
        c.markets[0].oracle.primaryFeed = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.BadMarket.selector, 0, "primary feed has no code"));
        script.deploy(c);

        c = _cfg(governor);
        c.markets[0].oracle.secondaryFeed = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployStage3.BadMarket.selector, 0, "zero secondary feed (set M<i>_SINGLE_SOURCE=true to accept)"
            )
        );
        script.deploy(c);
        c.markets[0].singleSourceOk = true; // explicit single-source opt-in (V17)
        assertFalse(script.deploy(c).marketsListed);

        c = _cfg(governor);
        c.markets[1].oracle.btcFeed = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.BadMarket.selector, 1, "zero BTC feed"));
        script.deploy(c);

        c = _cfg(governor);
        c.markets[1].oracle.stockToken = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(DeployStage3.BadMarket.selector, 1, "multiplier mode needs a stock token with code")
        );
        script.deploy(c);

        c = _cfg(governor);
        c.markets[1].oracle.calendarId = 7;
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.BadMarket.selector, 1, "calendar id not in CALENDAR_IDS"));
        script.deploy(c);
    }

    function test_deploy_refusesZeroCoreInputs() public {
        DeployStage3.Config memory c = _cfg(governor);
        c.sats = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.ZeroInput.selector, "SATS"));
        script.deploy(c);
        c = _cfg(governor);
        c.sequencerFeed = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.ZeroInput.selector, "SEQUENCER_FEED"));
        script.deploy(c);
        c = _cfg(governor);
        c.wotsVerifier = makeAddr("nocode");
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.NoCode.selector, "WOTS_VERIFIER", c.wotsVerifier));
        script.deploy(c);
        c = _cfg(governor);
        c.minExecutionFee = 0;
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.ZeroInput.selector, "MIN_EXECUTION_FEE"));
        script.deploy(c);
    }

    /// The env reader (the only test touching these env names).
    function test_readConfig_fromEnv() public {
        vm.setEnv("SATS", vm.toString(sats));
        vm.setEnv("WOTS_VERIFIER", vm.toString(wots));
        vm.setEnv("SEQUENCER_FEED", vm.toString(address(seq)));
        vm.setEnv("GOVERNOR", vm.toString(governor));
        vm.setEnv("FEE_RECIPIENT", vm.toString(recipient));
        vm.setEnv("MIN_EXECUTION_FEE", "250");
        vm.setEnv("LP_NAME", "Sable LP");
        vm.setEnv("LP_SYMBOL", "sLP");
        vm.setEnv("MARKET_COUNT", "1");
        vm.setEnv("CALENDAR_IDS", "1");
        vm.setEnv("CAL1_STARTS", "52200,138600");
        vm.setEnv("CAL1_ENDS", "75600,162000");
        vm.setEnv("M0_NAME", "NVDA-BTC");
        vm.setEnv("M0_KIND", "linear");
        vm.setEnv("M0_PRIMARY_FEED", vm.toString(address(stk)));
        vm.setEnv("M0_SECONDARY_FEED", vm.toString(address(stk2)));
        vm.setEnv("M0_BTC_FEED", vm.toString(address(btc)));
        vm.setEnv("M0_STOCK_TOKEN", vm.toString(address(token)));
        vm.setEnv("M0_MULTIPLIER_MODE", "multiply");
        vm.setEnv("M0_CALENDAR_ID", "1");
        ISableRiskConfig.MarketParams memory p = stockParams();
        string[15] memory k = [
            "FEE_BPS",
            "MAX_LEVERAGE_X",
            "MMR_BPS",
            "MAX_DEVIATION_BPS",
            "MAX_MOVE_BPS",
            "MAX_CLOSE_STALENESS_SEC",
            "HEARTBEAT_SEC",
            "BTC_HEARTBEAT_SEC",
            "GRACE_SEC",
            "GAP_BAND_BPS",
            "SKEW_SCALE",
            "OI_CAP_LONG",
            "OI_CAP_SHORT",
            "MIN_SIZE",
            "PER_BLOCK_NOTIONAL_CAP_SATS"
        ];
        uint256[15] memory v = [
            p.feeBps,
            p.maxLeverageX,
            p.mmrBps,
            p.maxDeviationBps,
            p.maxMoveBps,
            p.maxCloseStalenessSec,
            p.heartbeatSec,
            p.btcHeartbeatSec,
            p.graceSec,
            p.gapBandBps,
            p.skewScale,
            p.oiCapLong,
            p.oiCapShort,
            p.minSize,
            p.perBlockNotionalCapSats
        ];
        for (uint256 i = 0; i < 15; i++) {
            vm.setEnv(string.concat("M0_", k[i]), vm.toString(v[i]));
        }
        DeployStage3.Config memory c = script.readConfig();
        assertEq(c.sats, sats);
        assertEq(c.minExecutionFee, 250);
        assertEq(c.markets.length, 1);
        assertEq(c.markets[0].name, "NVDA-BTC");
        assertEq(uint8(c.markets[0].oracle.kind), uint8(ISableRiskConfig.MarketKind.Linear));
        assertEq(uint8(c.markets[0].oracle.multiplierMode), uint8(ISableRiskConfig.MultiplierMode.Multiply));
        assertEq(c.markets[0].oracle.secondaryFeed, address(stk2));
        assertEq(c.markets[0].oracle.btcSecondaryFeed, address(0));
        assertEq(abi.encode(c.markets[0].params), abi.encode(p));
        assertEq(c.calendars.length, 1);
        assertEq(c.calendars[0].sessions.length, 2);
        assertEq(c.calendars[0].sessions[1].start, 138_600);
        // with DEPLOYMENTS_FILE "-" the full run deploys without writing anything
        vm.setEnv("DEPLOYMENTS_FILE", "-");
        DeployStage3.Deployed memory d = script.run();
        assertEq(SableRiskConfig(d.riskConfig).governor(), governor);
        assertFalse(d.marketsListed);
        // a bad kind is refused
        vm.setEnv("M0_KIND", "spot");
        vm.expectRevert(
            abi.encodeWithSelector(DeployStage3.BadMarket.selector, 0, "M<i>_KIND must be inverse or linear")
        );
        script.readConfig();
    }
}
