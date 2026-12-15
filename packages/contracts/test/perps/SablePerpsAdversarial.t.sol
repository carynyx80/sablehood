// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SablePerpsBase} from "./SablePerpsBase.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {SablePerpsCalc} from "../../src/perps/SablePerpsCalc.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";

/// @notice Section 9 adversarial cases for SablePerps on the real SableSats collateral: bad oracle rounds, stale /
///         diverging / sequencer-down feeds, same-block and older-round execution, the LP sandwich around a trader
///         loss, and dust-order griefing. Reentrancy via token hooks is in SablePerpsReentrancyTest below.
contract SablePerpsAdversarialTest is SablePerpsBase {
    SablePerps.OrderKind internal constant INC = SablePerps.OrderKind.MarketIncrease;
    SablePerps.OrderKind internal constant DEC = SablePerps.OrderKind.MarketDecrease;
    uint256 internal constant SIZE = 10_000e18;

    // ------------------------------------------------------------------ bad rounds never execute

    function _pendingOpen() internal returns (uint256 id) {
        _deposit(alice, 2e6);
        id = _request(alice, BTC, true, SIZE, 1e6, type(uint256).max, INC);
        vm.warp(block.timestamp + 1);
        vm.roll(block.number + 1);
    }

    function _assertNotExecutable(uint256 id) internal {
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OrderNotYetExecutable.selector, id));
        perps.executeOrder(id);
        assertEq(_pos(alice, BTC).size, 0);
    }

    function test_adv_zeroNegativeHugeAnswers_neverExecute() public {
        uint256 id = _pendingOpen();
        int256[3] memory bad = [int256(0), int256(-100_000e8), int256(type(int256).max)];
        for (uint256 i = 0; i < 3; i++) {
            btcFeed.push(bad[i]);
            btcFeed2.push(bad[i]);
            // the oracle falls back to the last accepted (older) round: never "fresher than the request"
            ISableOracle.PriceData memory pd = oracle.getPrice(BTC);
            assertEq(pd.price, 100_000e18);
            assertTrue(pd.reasons & oracle.REASON_INVALID() != 0);
            _assertNotExecutable(id);
        }
        // a good round executes at the good price
        _pushPrices();
        _execute(id);
        assertEq(_pos(alice, BTC).entry, 100_000e18);
    }

    function test_adv_answeredInRoundBehind_neverExecutes() public {
        uint256 id = _pendingOpen();
        btcFeed.setRaw(50, 120_000e8, block.timestamp, block.timestamp, 49);
        btcFeed2.setRaw(50, 120_000e8, block.timestamp, block.timestamp, 49);
        _assertNotExecutable(id);
    }

    function test_adv_olderRound_neverExecutes() public {
        uint256 id = _pendingOpen();
        // new round ids, but answered before (or exactly at) the request time
        btcFeed.pushAt(100_500e8, block.timestamp - 5);
        btcFeed2.pushAt(100_500e8, block.timestamp - 5);
        _assertNotExecutable(id);
        btcFeed.pushAt(100_500e8, block.timestamp - 1);
        btcFeed2.pushAt(100_500e8, block.timestamp - 1);
        _assertNotExecutable(id);
        _pushPrices();
        _execute(id);
        assertEq(_pos(alice, BTC).size, SIZE);
    }

    function test_adv_sameBlock_neverExecutes() public {
        _deposit(alice, 2e6);
        _pushPrices();
        uint256 id = _request(alice, BTC, true, SIZE, 1e6, type(uint256).max, INC);
        _pushPrices(); // same timestamp as the request
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OrderNotYetExecutable.selector, id));
        perps.executeOrder(id);
    }

    function test_adv_stale_expiresInsteadOfExecutingOnOldPrice() public {
        _open(bob, BTC, false, SIZE, 1e6);
        uint256 id = _pendingOpen();
        // feeds go silent: nothing newer than the request ever arrives
        vm.warp(block.timestamp + 3601 + 300);
        ISableOracle.PriceData memory pd = oracle.getPrice(BTC);
        assertEq(uint8(pd.status), uint8(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_STALE() != 0);
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, SablePerpsCalc.CancelReason.Expired);
        _execute(id);
        assertEq(perps.freeCollateral(alice), 2e6 - MIN_FEE);
        // further: frozen-stale blocks funding pokes and liquidations
        vm.warp(block.timestamp + 3600);
        pd = oracle.getPrice(BTC);
        assertEq(uint8(pd.status), uint8(ISableOracle.MarketStatus.Frozen));
        vm.expectRevert(abi.encodeWithSelector(SablePerps.MarketFrozen.selector, BTC));
        perps.pokeFunding(BTC);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.LiquidationsPaused.selector, BTC));
        perps.liquidate(bob, BTC);
    }

    function test_adv_divergingSecondary_closeOnly() public {
        _open(bob, BTC, true, SIZE, 1e6);
        _deposit(alice, 2e6);
        uint256 inc = _request(alice, BTC, true, SIZE, 1e6, type(uint256).max, INC);
        _deposit(bob, MIN_FEE);
        uint256 dec = _request(bob, BTC, true, SIZE, 0, 0, DEC);
        vm.warp(block.timestamp + 1);
        vm.roll(block.number + 1);
        btcFeed.push(100_000e8);
        btcFeed2.push(103_000e8); // 3% > 1% max deviation
        ISableOracle.PriceData memory pd = oracle.getPrice(BTC);
        assertTrue(pd.reasons & oracle.REASON_DIVERGENCE() != 0);
        vm.expectEmit(address(perps));
        emit OrderCancelled(inc, keeper, SablePerpsCalc.CancelReason.MarketNotOpen);
        _execute(inc);
        _execute(dec); // closing is still allowed
        assertEq(_pos(bob, BTC).size, 0);
    }

    function test_adv_sequencerDown_thenGrace() public {
        _open(bob, BTC, true, SIZE, 1e6);
        _setBtc(90_000e8); // bob is liquidatable
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2); // down
        vm.expectRevert(abi.encodeWithSelector(SablePerps.LiquidationsPaused.selector, BTC));
        perps.liquidate(bob, BTC);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.MarketFrozen.selector, BTC));
        perps.pokeFunding(BTC);
        // back up: grace period is close-only, but liquidations are allowed again
        vm.warp(block.timestamp + 10);
        seq.setRaw(3, 0, block.timestamp, block.timestamp, 3);
        _pushPrices();
        ISableOracle.PriceData memory pd = oracle.getPrice(BTC);
        assertEq(uint8(pd.status), uint8(ISableOracle.MarketStatus.CloseOnly));
        assertTrue(pd.reasons & oracle.REASON_SEQUENCER_GRACE() != 0);
        _deposit(alice, 2e6);
        uint256 id = _request(alice, BTC, true, SIZE, 1e6, type(uint256).max, INC);
        _step(1);
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, SablePerpsCalc.CancelReason.MarketNotOpen);
        _execute(id);
        if (pd.liquidationsAllowed) {
            vm.prank(liquidator);
            perps.liquidate(bob, BTC);
            assertEq(_pos(bob, BTC).size, 0);
        }
    }

    function test_adv_marketHoursTransition() public {
        // open during the session
        _open(alice, NVDA, true, 10e18, 2e6);
        // request an increase just before the close, execute just after it: cancelled, refunded
        vm.warp(MONDAY + 21 hours - 1);
        _pushPrices();
        _deposit(alice, 1e6);
        uint256 id = _request(alice, NVDA, true, 1e18, 5e5, type(uint256).max, INC);
        vm.warp(MONDAY + 21 hours + 1);
        vm.roll(block.number + 1);
        _pushPrices();
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, SablePerpsCalc.CancelReason.MarketNotOpen);
        _execute(id);
        // closing after hours works while the price is fresh
        _close(alice, NVDA);
        assertEq(_pos(alice, NVDA).size, 0);
        _assertCustody(_accts());
    }

    // ------------------------------------------------------------------ LP sandwich around a trader loss

    function test_adv_lpSandwichAroundLoss_gainsNothing() public {
        // a large losing position: its loss is already in NAV (pool marks unrealised trader pnl)
        _open(alice, BTC, true, 1_000_000e18, 2e8); // $1M, 2 BTC
        _setBtc(95_000e8);
        _deposit(alice, MIN_FEE);
        uint256 id = _request(alice, BTC, true, 1_000_000e18, 0, 0, DEC);

        // attacker front-runs the close with an LP deposit ...
        address mev = makeAddr("mev");
        uint256 stake = 5e10;
        _mint(mev, stake);
        vm.startPrank(mev);
        sats.approve(address(pool), stake);
        uint256 shares = pool.deposit(stake, mev);
        vm.stopPrank();
        uint256 navBefore = pool.nav();

        // ... the loss is realised ...
        _step(1);
        _execute(id);
        assertEq(_pos(alice, BTC).size, 0);
        uint256 navAfter = pool.nav();

        // ... and back-runs with a withdrawal (cooldown applies)
        vm.prank(mev);
        uint256 rid = pool.requestWithdrawal(shares);
        vm.warp(block.timestamp + rc.lpCooldownSec());
        _pushPrices();
        vm.prank(mev);
        uint256 out = pool.claimWithdrawal(rid);

        // NAV moved only by the close fee (and the funding/borrow accrued in one second), not by the realised loss
        assertLt(navAfter - navBefore, 2e6, "realising a marked loss does not move NAV");
        // the attacker's take is at most its pro-rata share of that fee: a few sats, never a share of the loss
        uint256 lossShare = uint256(int256(2e8)) * stake / (pool.totalAssets() + stake);
        assertLe(out, stake + 1e6);
        assertLt(out - stake, lossShare / 100, "no share of the realised loss");
    }

    // ------------------------------------------------------------------ dust griefing

    function test_adv_dustOrders_costTheGriefer() public {
        _deposit(carol, 1e6);
        vm.startPrank(carol);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.BelowMinSize.selector, 1e18));
        perps.requestOrder(BTC, true, 1, 1e6, type(uint256).max, MIN_FEE, INC);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.ExecutionFeeTooLow.selector, MIN_FEE));
        perps.requestOrder(BTC, true, 1e18, 1e5, type(uint256).max, 0, INC);
        vm.stopPrank();

        // 40 minimum-size orders: each escrows the execution fee, every keeper execution is paid by the griefer
        uint256[] memory ids = new uint256[](40);
        for (uint256 i = 0; i < 40; i++) {
            ids[i] = _request(carol, BTC, i % 2 == 0, 1e18, 1000, i % 2 == 0 ? type(uint256).max : 0, INC);
        }
        assertEq(perps.freeCollateral(carol), 1e6 - 40 * (1000 + MIN_FEE));
        // a victim's order in the same block is unaffected (per-account block caps, independent ids)
        _deposit(alice, 2e6);
        uint256 v = _request(alice, BTC, true, SIZE, 1e6, type(uint256).max, INC);
        _step(1);
        _execute(v);
        assertEq(_pos(alice, BTC).size, SIZE);
        uint256 kb = sats.balanceOf(keeper);
        for (uint256 i = 0; i < 40; i++) {
            _execute(ids[i]);
        }
        assertEq(sats.balanceOf(keeper) - kb, 40 * MIN_FEE, "the griefer paid every keeper execution");
        assertEq(perps.pendingOrderCount(carol), 0);
        _assertCustody(_accts());
    }
}

// ====================================================================== reentrancy via token hooks (test only)

interface ITransferHook {
    function onTokenTransfer() external;
}

/// Test-only collateral with an ERC-777-style callback into registered accounts on every transfer in or out.
contract HookedSats is ERC20 {
    mapping(address => bool) public hooked;

    constructor() ERC20("Hooked Sats", "hSATS") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setHooked(address a, bool on) external {
        hooked[a] = on;
    }

    function decimals() public pure override returns (uint8) {
        return 8;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from != address(0) && hooked[from]) ITransferHook(from).onTokenTransfer();
        if (to != address(0) && hooked[to]) ITransferHook(to).onTokenTransfer();
    }
}

/// Re-enters SablePerps from the token callback with a configurable call and records what happened.
contract Reenterer is ITransferHook {
    SablePerps public immutable perps;
    bytes public reenterCall;
    bytes public lastRevert;
    uint256 public attempts;
    bool public reenterSucceeded;

    constructor(SablePerps perps_, IERC20 token) {
        perps = perps_;
        token.approve(address(perps_), type(uint256).max);
    }

    function setReenter(bytes calldata data) external {
        reenterCall = data;
    }

    function call(bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = address(perps).call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    function onTokenTransfer() external {
        bytes memory data = reenterCall;
        if (data.length == 0) return;
        attempts++;
        (bool ok, bytes memory ret) = address(perps).call(data);
        if (ok) reenterSucceeded = true;
        else lastRevert = ret;
    }
}

contract SablePerpsReentrancyTest is SablePerpsBase {
    SablePerps.OrderKind internal constant INC = SablePerps.OrderKind.MarketIncrease;
    SablePerps.OrderKind internal constant DEC = SablePerps.OrderKind.MarketDecrease;
    HookedSats internal hsats;
    Reenterer internal evil;

    function setUp() public override {
        vm.warp(MONDAY + 15 hours);
        hsats = new HookedSats();
        _deploy(IERC20(address(hsats)), new WotsVerifier());
        evil = new Reenterer(perps, sats);
        _mint(address(evil), 1e10);
        hsats.setHooked(address(evil), true);
    }

    function _mint(address to, uint256 amount) internal override {
        hsats.mint(to, amount);
    }

    function _assertBlocked() internal view {
        assertGt(evil.attempts(), 0, "hook fired");
        assertFalse(evil.reenterSucceeded(), "reentry must fail");
        assertEq(bytes4(evil.lastRevert()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    function _evilAccounts() internal view returns (address[] memory a) {
        a = new address[](4);
        (a[0], a[1], a[2], a[3]) = (alice, bob, carol, address(evil));
    }

    function test_reenter_withdrawDuringWithdraw() public {
        evil.call(abi.encodeCall(SablePerps.depositCollateral, (4e6)));
        evil.setReenter(abi.encodeWithSignature("withdrawCollateral(address,uint256)", address(evil), 3e6));
        evil.call(abi.encodeWithSignature("withdrawCollateral(address,uint256)", address(evil), 3e6));
        _assertBlocked();
        assertEq(perps.freeCollateral(address(evil)), 1e6, "paid out once");
        _assertCustody(_evilAccounts());
    }

    function test_reenter_withdrawDuringDeposit() public {
        evil.call(abi.encodeCall(SablePerps.depositCollateral, (4e6)));
        evil.setReenter(abi.encodeWithSignature("withdrawCollateral(address,uint256)", address(evil), 4e6));
        evil.call(abi.encodeCall(SablePerps.depositCollateral, (1e6)));
        _assertBlocked();
        assertEq(perps.freeCollateral(address(evil)), 5e6);
        _assertCustody(_evilAccounts());
    }

    function test_reenter_keeperFeeCallback() public {
        _deposit(alice, 5e6);
        uint256 a = _request(alice, BTC, true, 10_000e18, 1e6, type(uint256).max, INC);
        uint256 b = _request(alice, BTC, true, 10_000e18, 1e6, type(uint256).max, INC);
        _step(1);
        // the keeper is the hooked contract: its fee transfer tries to execute order b inside order a
        evil.setReenter(abi.encodeCall(SablePerps.executeOrder, (b)));
        evil.call(abi.encodeCall(SablePerps.executeOrder, (a)));
        _assertBlocked();
        assertEq(_pos(alice, BTC).size, 10_000e18);
        assertEq(views.getOrder(b).account, alice, "b still pending");
        evil.setReenter("");
        _execute(b);
        assertEq(_pos(alice, BTC).size, 20_000e18);
        _assertCustody(_evilAccounts());
    }

    function test_reenter_liquidatorRewardCallback() public {
        _open(alice, BTC, true, 10_000e18, 1e6);
        _open(bob, BTC, true, 10_000e18, 1e6);
        _setBtc(91_500e8); // liquidatable with positive equity: the liquidator is paid
        evil.setReenter(abi.encodeCall(SablePerps.liquidate, (bob, BTC)));
        evil.call(abi.encodeCall(SablePerps.liquidate, (alice, BTC)));
        _assertBlocked();
        assertEq(_pos(alice, BTC).size, 0);
        assertEq(_pos(bob, BTC).size, 10_000e18, "bob not liquidated inside the callback");
        _assertCustody(_evilAccounts());
    }

    function test_reenter_exitPayoutCallback() public {
        _deposit(alice, 3e6);
        vm.startPrank(alice);
        perps.setRoot(keccak256("alice root"));
        perps.requestExit(address(evil));
        vm.warp(block.timestamp + 14 days);
        vm.stopPrank();
        // the payout recipient re-enters to pull the (already zeroed) balance again
        evil.setReenter(abi.encodeCall(SablePerps.executeExit, ()));
        uint256 before = sats.balanceOf(address(evil));
        vm.prank(alice);
        perps.executeExit();
        _assertBlocked();
        assertEq(sats.balanceOf(address(evil)) - before, 3e6);
        assertTrue(perps.closed(alice));
        _assertCustody(_evilAccounts());
    }

    function test_reenter_requestOrderDuringDeposit() public {
        evil.call(abi.encodeCall(SablePerps.depositCollateral, (4e6)));
        evil.setReenter(
            abi.encodeCall(SablePerps.requestOrder, (BTC, true, 10_000e18, 1e6, type(uint256).max, MIN_FEE, INC))
        );
        evil.call(abi.encodeCall(SablePerps.depositCollateral, (1e6)));
        _assertBlocked();
        assertEq(perps.nextOrderId(), 0);
    }
}
