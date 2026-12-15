// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PerpsFixtures} from "./PerpsFixtures.sol";
import {MockAggregator, MockUiToken} from "./mocks/MockAggregator.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {IWotsVerifier} from "../../src/interfaces/IWotsVerifier.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {FeeCollector} from "../../src/perps/FeeCollector.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {SablePerpsCalc} from "../../src/perps/SablePerpsCalc.sol";
import {SablePerpsViews} from "../../src/perps/SablePerpsViews.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISablePool} from "../../src/perps/interfaces/ISablePool.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {IAggregatorV3} from "../../src/perps/interfaces/IAggregatorV3.sol";

/// @notice Full stage-3 system for SablePerps tests: real SableSats (this test is its bridge, so it can mint),
///         SableRiskConfig, SableOracle on test-only feeds, SablePool, FeeCollector, SablePerpsCalc, SablePerps,
///         SablePerpsViews and the real WotsVerifier. Markets: 0 = BTC-USD (inverse, two sources), 1 = NVDA-BTC
///         (linear, two sources, weekday session calendar, uiMultiplier token).
abstract contract SablePerpsBase is PerpsFixtures {
    /// Monday 2026-12-14 00:00 UTC.
    uint256 internal constant MONDAY = 1_797_206_400;
    uint256 internal constant BTC = 0;
    uint256 internal constant NVDA = 1;
    uint256 internal constant MIN_FEE = 100; // sats
    uint256 internal constant LP_ASSETS = 1e11; // 1,000 BTC in sats

    int256 internal btcUsd = 100_000e8;
    int256 internal stkUsd = 500e8;

    SableSats internal satsToken;
    IERC20 internal sats;
    SableRiskConfig internal rc;
    SableOracle internal oracle;
    SablePool internal pool;
    FeeCollector internal fc;
    SablePerpsCalc internal calc;
    SablePerps internal perps;
    SablePerpsViews internal views;
    IWotsVerifier internal verifier;
    MockAggregator internal btcFeed;
    MockAggregator internal btcFeed2;
    MockAggregator internal stkFeed;
    MockAggregator internal stkFeed2;
    MockAggregator internal seq;
    MockUiToken internal uiToken;

    address internal gov = makeAddr("governor");
    address internal lp = makeAddr("lp");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal keeper = makeAddr("keeper");
    address internal liquidator = makeAddr("liquidator");
    address internal feeRecipient = makeAddr("feeRecipient");

    // SablePerps events
    event CollateralDeposited(address indexed account, uint256 amount);
    event CollateralWithdrawn(address indexed account, address indexed to, uint256 amount, bool withKey, uint32 leaf);
    event OrderRequested(
        uint256 indexed id,
        address indexed account,
        uint256 indexed market,
        SablePerps.OrderKind kind,
        bool isLong,
        uint256 sizeDelta,
        uint256 collateralDelta,
        uint256 acceptablePrice,
        uint256 executionFee
    );
    event OrderExecuted(uint256 indexed id, address indexed keeper, uint256 price);
    event OrderCancelled(uint256 indexed id, address indexed by, SablePerpsCalc.CancelReason reason);
    event PositionOpened(
        address indexed account,
        uint256 indexed market,
        bool isLong,
        uint256 size,
        uint256 entry,
        uint256 collateral,
        uint256 reserve,
        uint256 fee
    );
    event PositionIncreased(
        address indexed account,
        uint256 indexed market,
        uint256 sizeDelta,
        uint256 price,
        uint256 size,
        uint256 entry,
        uint256 collateral,
        uint256 reserve,
        uint256 fee
    );
    event PositionDecreased(
        address indexed account,
        uint256 indexed market,
        uint256 sizeDelta,
        uint256 price,
        int256 pnl,
        uint256 fee,
        uint256 payout,
        uint256 size,
        uint256 collateral,
        uint256 reserve
    );
    event PositionClosed(
        address indexed account, uint256 indexed market, uint256 price, int256 pnl, uint256 fee, uint256 payout
    );
    event PositionSettled(address indexed account, uint256 indexed market, int256 funding, uint256 borrow);
    event Liquidated(
        address indexed account,
        uint256 indexed market,
        address indexed liquidator,
        uint256 price,
        uint256 size,
        int256 pnl,
        uint256 liquidatorReward,
        uint256 toPool,
        uint256 badDebt
    );
    event FundingUpdated(uint256 indexed market, int256 rate, int256 fundingIndex, uint256 borrowIndex);
    event FundingToPool(uint256 amount);
    event FundingShortfall(address indexed account, uint256 indexed market, uint256 shortfall, uint256 covered);
    event ExitPayout(address indexed account, address indexed to, uint256 amount, bool ok);
    // PqGuard events
    event RootSet(address indexed account, bytes32 indexed root);
    event RootRotated(address indexed account, bytes32 indexed oldRoot, bytes32 indexed newRoot);
    event RootRetired(address indexed account, bytes32 indexed root);
    event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action);
    event ExitRequested(address indexed account, uint64 indexed nonce, address to, uint64 unlockAt, uint64 expiresAt);
    event ExitCancelled(address indexed account, uint64 indexed nonce, uint32 leaf, bool wasPending);
    event ExitExecuted(address indexed account, uint64 indexed nonce, address to);

    function setUp() public virtual {
        vm.warp(MONDAY + 15 hours);
        satsToken = new SableSats("Sable Sats", "sbSATS", address(this));
        _deploy(IERC20(address(satsToken)), new WotsVerifier());
    }

    /// Deploys everything around `token` / `verifier_` (also used with a hooked token and an accept-all verifier).
    function _deploy(IERC20 token, IWotsVerifier verifier_) internal {
        sats = token;
        verifier = verifier_;
        rc = new SableRiskConfig(gov);
        seq = new MockAggregator(0);
        seq.setRaw(1, 0, MONDAY - 30 days, MONDAY - 30 days, 1);
        oracle = new SableOracle(rc, IAggregatorV3(address(seq)));
        btcFeed = new MockAggregator(8);
        btcFeed2 = new MockAggregator(8);
        stkFeed = new MockAggregator(8);
        stkFeed2 = new MockAggregator(8);
        uiToken = new MockUiToken();
        _pushPrices();
        vm.startPrank(gov);
        rc.addMarket("BTC-USD", btcParams(), inverseCfg(address(btcFeed), address(btcFeed2)));
        rc.addMarket(
            "NVDA-BTC",
            stockParams(),
            linearCfg(address(stkFeed), address(stkFeed2), address(btcFeed), address(0), address(uiToken), 1)
        );
        ISableOracle.Session[] memory ss = new ISableOracle.Session[](5);
        for (uint256 d = 0; d < 5; d++) {
            // 14:30-21:00 UTC Monday..Friday
            ss[d] = ISableOracle.Session(uint32(d * 1 days + 52_200), uint32(d * 1 days + 75_600));
        }
        oracle.setCalendar(1, ss);
        vm.stopPrank();

        pool = new SablePool(sats, rc, "Sable LP", "sLP");
        fc = new FeeCollector(sats, gov, feeRecipient);
        calc = new SablePerpsCalc(rc, pool);
        perps = new SablePerps(sats, pool, oracle, rc, calc, address(fc), verifier, MIN_FEE);
        pool.setPerps(address(perps));
        views = new SablePerpsViews(perps);
        oracle.updatePrice(BTC);
        oracle.updatePrice(NVDA);

        _mint(lp, 10 * LP_ASSETS);
        vm.startPrank(lp);
        sats.approve(address(pool), type(uint256).max);
        pool.deposit(LP_ASSETS, lp);
        vm.stopPrank();
        address[3] memory traders = [alice, bob, carol];
        for (uint256 i = 0; i < 3; i++) {
            _mint(traders[i], 1e10);
            vm.prank(traders[i]);
            sats.approve(address(perps), type(uint256).max);
        }
    }

    function _mint(address to, uint256 amount) internal virtual {
        satsToken.mint(to, amount);
    }

    // ------------------------------------------------------------------ prices

    /// Pushes a fresh round (updatedAt = now) with the current prices to every feed.
    function _pushPrices() internal {
        btcFeed.push(btcUsd);
        btcFeed2.push(btcUsd);
        stkFeed.push(stkUsd);
        stkFeed2.push(stkUsd);
    }

    function _setBtc(int256 usd8) internal {
        btcUsd = usd8;
        _pushPrices();
    }

    function _setStock(int256 usd8) internal {
        stkUsd = usd8;
        _pushPrices();
    }

    /// Moves time forward by `dt` seconds and publishes fresh rounds.
    function _step(uint256 dt) internal {
        vm.warp(block.timestamp + dt);
        vm.roll(block.number + 1);
        _pushPrices();
    }

    function _price(uint256 market) internal view returns (uint256) {
        return oracle.getPrice(market).price;
    }

    // ------------------------------------------------------------------ actions

    function _deposit(address who, uint256 amount) internal {
        vm.prank(who);
        perps.depositCollateral(amount);
    }

    function _request(
        address who,
        uint256 market,
        bool isLong,
        uint256 size,
        uint256 coll,
        uint256 acceptable,
        SablePerps.OrderKind kind
    ) internal returns (uint256 id) {
        vm.prank(who);
        id = perps.requestOrder(market, isLong, size, coll, acceptable, MIN_FEE, kind);
    }

    function _any(bool isLong, SablePerps.OrderKind kind) internal pure returns (uint256) {
        bool isMax = isLong == (kind == SablePerps.OrderKind.MarketIncrease);
        return isMax ? type(uint256).max : 0;
    }

    function _execute(uint256 id) internal {
        vm.prank(keeper);
        perps.executeOrder(id);
    }

    /// Request, publish a fresh round one second later, execute.
    function _trade(address who, uint256 market, bool isLong, uint256 size, uint256 coll, SablePerps.OrderKind kind)
        internal
        returns (uint256 id)
    {
        id = _request(who, market, isLong, size, coll, _any(isLong, kind), kind);
        _step(1);
        _execute(id);
    }

    function _open(address who, uint256 market, bool isLong, uint256 size, uint256 coll) internal returns (uint256) {
        _deposit(who, coll + MIN_FEE);
        return _trade(who, market, isLong, size, coll, SablePerps.OrderKind.MarketIncrease);
    }

    function _close(address who, uint256 market) internal returns (uint256) {
        SablePerpsCalc.Position memory p = views.getPosition(who, market);
        _deposit(who, MIN_FEE);
        return _trade(who, market, p.isLong, p.size, 0, SablePerps.OrderKind.MarketDecrease);
    }

    function _pos(address who, uint256 market) internal view returns (SablePerpsCalc.Position memory) {
        return views.getPosition(who, market);
    }

    function _setParams(uint256 market, ISableRiskConfig.MarketParams memory p) internal {
        vm.prank(gov);
        rc.setMarketParams(market, p);
    }

    function _setGlobal(ISableRiskConfig.GlobalParam p, uint256 v) internal {
        vm.prank(gov);
        rc.setGlobalParam(p, v);
    }

    // ------------------------------------------------------------------ accounting

    /// Σ free collateral + escrow + position collateral of `accts` (all accounts that ever traded).
    function _traderBook(address[] memory accts) internal view returns (uint256 free, uint256 posColl) {
        for (uint256 i = 0; i < accts.length; i++) {
            free += perps.freeCollateral(accts[i]);
            for (uint256 m = 0; m < 2; m++) {
                posColl += _pos(accts[i], m).collateral;
            }
        }
    }

    function _escrow() internal view returns (uint256 e) {
        uint256 n = perps.nextOrderId();
        for (uint256 i = 0; i < n; i++) {
            SablePerps.Order memory o = views.getOrder(i);
            if (o.account == address(0)) continue;
            e += o.executionFee + (o.kind == SablePerps.OrderKind.MarketIncrease ? o.collateralDelta : 0);
        }
    }

    /// The custody identity of SablePerps: balance == Σ free + Σ escrow + Σ position collateral + fundingFloat.
    function _assertCustody(address[] memory accts) internal view {
        (uint256 free, uint256 posColl) = _traderBook(accts);
        int256 expected = int256(free + _escrow() + posColl) + perps.fundingFloat();
        assertEq(int256(sats.balanceOf(address(perps))), expected, "perps custody identity");
    }

    function _accts() internal view returns (address[] memory a) {
        a = new address[](3);
        (a[0], a[1], a[2]) = (alice, bob, carol);
    }
}
