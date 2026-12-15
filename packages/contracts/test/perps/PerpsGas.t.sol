// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsFixtures} from "./PerpsFixtures.sol";
import {MockAggregator, MockUiToken} from "./mocks/MockAggregator.sol";
import {MockSats} from "./mocks/MockSats.sol";
import {MockPerps} from "./mocks/MockPerps.sol";
import {PerpsMathHarness} from "./harness/PerpsMathHarness.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {FeeCollector} from "../../src/perps/FeeCollector.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISablePool} from "../../src/perps/interfaces/ISablePool.sol";
import {IPerpsAggregates} from "../../src/perps/interfaces/IPerpsAggregates.sol";
import {IAggregatorV3} from "../../src/perps/interfaces/IAggregatorV3.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Measures local execution gas of the perps building blocks. Writes docs/measurements/perps.json only
///         with WRITE_MEASUREMENTS=1 (`WRITE_MEASUREMENTS=1 forge test --offline --match-contract PerpsGasTest`).
/// @dev Numbers are EVM execution gas of the external call measured with gasleft() around it in a forge test
///      (cold storage where noted). They exclude the 21,000 intrinsic gas, calldata gas and any Arbitrum L1
///      data component (V25/V26 must be measured on testnet). Deterministic: no timestamps in the output.
contract PerpsGasTest is PerpsFixtures {
    uint256 internal constant MONDAY = 1_797_206_400;
    string internal constant OUT = "../../docs/measurements/perps.json";
    string internal constant K = "perps";

    SableRiskConfig internal rc;
    SableOracle internal oracle;
    MockAggregator internal btc;
    MockAggregator internal btc2;
    MockAggregator internal stk;
    MockAggregator internal stk2;
    MockAggregator internal seq;
    MockUiToken internal token;
    MockSats internal sats;
    SablePool internal pool;
    MockPerps internal perps;
    FeeCollector internal fc;
    PerpsMathHarness internal h;
    address internal gov = makeAddr("governor");
    address internal lp = makeAddr("lp");

    function setUp() public {
        vm.warp(MONDAY + 15 hours);
        rc = new SableRiskConfig(gov);
        seq = new MockAggregator(0);
        seq.setRaw(1, 0, MONDAY - 30 days, MONDAY - 30 days, 1);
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
            ss[d] = ISableOracle.Session(uint32(d * 1 days + 52_200), uint32(d * 1 days + 75_600));
        }
        oracle.setCalendar(1, ss);
        vm.stopPrank();

        sats = new MockSats();
        pool = new SablePool(IERC20(address(sats)), rc, "Sablehood LP", "sLP");
        perps = new MockPerps(ISablePool(address(pool)), IERC20(address(sats)));
        pool.setPerps(address(perps));
        sats.mint(lp, 1e12);
        sats.mint(address(perps), 1e12);
        vm.prank(lp);
        sats.approve(address(pool), type(uint256).max);
        fc = new FeeCollector(IERC20(address(sats)), gov, makeAddr("router"));
        h = new PerpsMathHarness();
    }

    function test_gas_writeMeasurements() public {
        string memory j;
        uint256 g;

        // ---------------- oracle
        g = gasleft();
        oracle.updatePrice(0);
        j = vm.serializeUint(K, "oracle.updatePrice.inverse.firstRound.cold", g - gasleft());
        btc.push(100_100e8);
        btc2.push(100_100e8);
        g = gasleft();
        oracle.updatePrice(0);
        j = vm.serializeUint(K, "oracle.updatePrice.inverse.newRound.withSecondaryAndSequencer", g - gasleft());
        g = gasleft();
        oracle.getPrice(0);
        j = vm.serializeUint(K, "oracle.getPrice.inverse.warm", g - gasleft());
        g = gasleft();
        oracle.updatePrice(1);
        j = vm.serializeUint(K, "oracle.updatePrice.linear.firstRound.withCalendarAndMultiplier", g - gasleft());
        stk.push(501e8);
        stk2.push(501e8);
        g = gasleft();
        oracle.updatePrice(1);
        j = vm.serializeUint(K, "oracle.updatePrice.linear.newRound", g - gasleft());
        g = gasleft();
        oracle.executionCheck(0, block.timestamp - 10);
        j = vm.serializeUint(K, "oracle.executionCheck.inverse", g - gasleft());

        // ---------------- pool
        g = gasleft();
        vm.prank(lp);
        pool.deposit(1e10, lp);
        j = vm.serializeUint(K, "pool.deposit.first.noMarkets", g - gasleft());
        IPerpsAggregates.MarketAggregate[] memory ms = new IPerpsAggregates.MarketAggregate[](2);
        ms[0].inverse = true;
        ms[0].price = 100_000e18;
        ms[0].longSide =
            IPerpsAggregates.SideAggregate(1e22, PerpsMath.inverseEntryAcc(true, 1e22, 99_000e18), 1e7, 9e7);
        ms[0].shortSide =
            IPerpsAggregates.SideAggregate(5e21, PerpsMath.inverseEntryAcc(false, 5e21, 101_000e18), 1e7, 9e7);
        ms[1].price = 500_000e18;
        ms[1].longSide = IPerpsAggregates.SideAggregate(1e21, PerpsMath.linearEntryAcc(1e21, 490_000e18), 1e8, 9e8);
        perps.setMarkets(ms);
        g = gasleft();
        pool.nav();
        j = vm.serializeUint(K, "pool.nav.2markets", g - gasleft());
        g = gasleft();
        vm.prank(lp);
        pool.deposit(1e9, lp);
        j = vm.serializeUint(K, "pool.deposit.2markets", g - gasleft());
        g = gasleft();
        vm.prank(lp);
        uint256 id = pool.requestWithdrawal(1e9);
        j = vm.serializeUint(K, "pool.requestWithdrawal", g - gasleft());
        vm.warp(block.timestamp + 48 hours);
        g = gasleft();
        vm.prank(lp);
        pool.claimWithdrawal(id);
        j = vm.serializeUint(K, "pool.claimWithdrawal.2markets", g - gasleft());
        g = gasleft();
        perps.reserve(1e9);
        j = vm.serializeUint(K, "pool.reserve.viaPerps", g - gasleft());
        g = gasleft();
        perps.payProfit(5e8, 1e8);
        j = vm.serializeUint(K, "pool.payProfit.viaPerps", g - gasleft());
        g = gasleft();
        perps.sendInflow(ISablePool.InflowKind.TradingFees, 600, 100);
        j = vm.serializeUint(K, "pool.recordInflow.viaPerps.incTransfer", g - gasleft());
        g = gasleft();
        perps.coverBadDebt(50);
        j = vm.serializeUint(K, "pool.coverBadDebt.viaPerps", g - gasleft());

        // ---------------- fee collector
        sats.mint(address(fc), 1e6);
        g = gasleft();
        fc.release();
        j = vm.serializeUint(K, "feeCollector.release", g - gasleft());

        // ---------------- math (via external harness; includes call overhead)
        g = gasleft();
        h.positionHealth(true, true, 1e22, 100_000e18, 95_000e18, 5e6, 10, 3, 6, 100);
        j = vm.serializeUint(K, "math.positionHealth.inverse.viaHarness", g - gasleft());
        g = gasleft();
        h.liquidationPrice(true, true, 1e22, 100_000e18, 5e6, 6, 100);
        j = vm.serializeUint(K, "math.liquidationPrice.inverse.viaHarness", g - gasleft());
        g = gasleft();
        h.skewFee(1e7, 6, 20, 1e23, 3e23, 1e24);
        j = vm.serializeUint(K, "math.skewFee.viaHarness", g - gasleft());
        g = gasleft();
        h.fundingAccrual(false, 1e9, 3e9, 5e23, 1e24, 3600, 500_000e18, true, 1e21);
        j = vm.serializeUint(K, "math.fundingAccrual.linear.viaHarness", g - gasleft());

        string memory meta = "meta";
        vm.serializeString(
            meta,
            "measures",
            "local EVM execution gas of one external call, gasleft() delta inside one forge test transaction (storage warm unless labelled cold); excludes 21000 intrinsic, calldata and Arbitrum L1 data gas"
        );
        vm.serializeString(
            meta, "toolchain", "forge 1.5.1, solc 0.8.26, optimizer 10000 runs, via_ir false, evm cancun"
        );
        vm.serializeString(meta, "feeds", "test-only mock aggregators (no real feed addresses)");
        string memory m = vm.serializeString(meta, "producedBy", "packages/contracts/test/perps/PerpsGas.t.sol");
        string memory root = "root";
        vm.serializeString(root, "meta", m);
        string memory out = vm.serializeString(root, "gas", j);
        if (vm.envOr("WRITE_MEASUREMENTS", false)) vm.writeJson(out, OUT);
    }
}
