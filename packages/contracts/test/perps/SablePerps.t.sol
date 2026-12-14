// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SablePerpsBase} from "./SablePerpsBase.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {SablePerpsCalc} from "../../src/perps/SablePerpsCalc.sol";
import {SablePerpsViews} from "../../src/perps/SablePerpsViews.sol";
import {SablePerpsEntry} from "../../src/perps/SablePerpsEntry.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {IWotsVerifier} from "../../src/interfaces/IWotsVerifier.sol";
import {ISablePool} from "../../src/perps/interfaces/ISablePool.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {IPerpsAggregates} from "../../src/perps/interfaces/IPerpsAggregates.sol";

/// @notice Unit tests: every SablePerps function, error and event (quantum-mode signatures with a real signer are in
///         SablePerpsQuantum.t.sol).
contract SablePerpsTest is SablePerpsBase {
    using Math for uint256;

    SablePerps.OrderKind internal constant INC = SablePerps.OrderKind.MarketIncrease;
    SablePerps.OrderKind internal constant DEC = SablePerps.OrderKind.MarketDecrease;

    uint256 internal constant SIZE = 10_000e18; // $10,000 of BTC-USD
    uint256 internal constant COLL = 1e6; // 0.01 BTC

    // ================================================================== construction

    function test_constructor_wiring() public view {
        assertEq(address(perps.sats()), address(sats));
        assertEq(address(perps.pool()), address(pool));
        assertEq(address(perps.oracle()), address(oracle));
        assertEq(address(perps.riskConfig()), address(rc));
        assertEq(address(perps.calc()), address(calc));
        assertEq(perps.feeCollector(), address(fc));
        assertEq(address(perps.verifier()), address(verifier));
        assertEq(perps.minExecutionFee(), MIN_FEE);
        assertEq(perps.MARGIN_WITHDRAW_TAG(), keccak256("sablehold/v1/margin-withdraw"));
        assertEq(perps.MARGIN_ROTATE_TAG(), keccak256("sablehold/v1/margin-rotate"));
        assertEq(perps.MARGIN_CANCEL_TAG(), keccak256("sablehold/v1/margin-cancel"));
        assertEq(address(calc.riskConfig()), address(rc));
        assertEq(address(calc.pool()), address(pool));
        assertEq(address(views.perps()), address(perps));
        assertEq(address(views.calc()), address(calc));
        assertEq(address(views.oracle()), address(oracle));
    }

    function test_constructor_rejectsZeroAddresses() public {
        IERC20 s = sats;
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(IERC20(address(0)), pool, oracle, rc, calc, address(fc), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, ISablePool(address(0)), oracle, rc, calc, address(fc), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, pool, ISableOracle(address(0)), rc, calc, address(fc), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, pool, oracle, ISableRiskConfig(address(0)), calc, address(fc), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, pool, oracle, rc, SablePerpsCalc(address(0)), address(fc), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, pool, oracle, rc, calc, address(0), verifier, 0);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SablePerps(s, pool, oracle, rc, calc, address(fc), IWotsVerifier(address(0)), 0);
        vm.expectRevert(SablePerpsCalc.ZeroAddress.selector);
        new SablePerpsCalc(ISableRiskConfig(address(0)), pool);
        vm.expectRevert(SablePerpsCalc.ZeroAddress.selector);
        new SablePerpsCalc(rc, ISablePool(address(0)));
        vm.expectRevert(SablePerpsViews.ZeroAddress.selector);
        new SablePerpsViews(SablePerps(address(0)));
    }

    function test_constructor_rejectsPoolOfAnotherAsset() public {
        vm.expectRevert(SablePerps.AssetMismatch.selector);
        new SablePerps(IERC20(address(oracle)), pool, oracle, rc, calc, address(fc), verifier, 0);
    }

    // ================================================================== collateral

    function test_deposit() public {
        vm.expectEmit(address(perps));
        emit CollateralDeposited(alice, 5e6);
        _deposit(alice, 5e6);
        assertEq(perps.freeCollateral(alice), 5e6);
        assertEq(sats.balanceOf(address(perps)), 5e6);
    }

    function test_deposit_reverts() public {
        vm.prank(alice);
        vm.expectRevert(SablePerps.ZeroAmount.selector);
        perps.depositCollateral(0);
        _closeAccount(alice);
        vm.prank(alice);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.depositCollateral(1);
    }

    function test_withdraw_walletOnly() public {
        _deposit(alice, 5e6);
        vm.expectEmit(address(perps));
        emit CollateralWithdrawn(alice, bob, 2e6, false, 0);
        vm.prank(alice);
        perps.withdrawCollateral(bob, 2e6);
        assertEq(perps.freeCollateral(alice), 3e6);
        assertEq(sats.balanceOf(bob), 1e10 + 2e6);
    }

    function test_withdraw_walletOnly_reverts() public {
        _deposit(alice, 5e6);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        perps.withdrawCollateral(address(0), 1);
        vm.expectRevert(SablePerps.ZeroAmount.selector);
        perps.withdrawCollateral(alice, 0);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.InsufficientFreeCollateral.selector, 5e6, 5e6 + 1));
        perps.withdrawCollateral(alice, 5e6 + 1);
        perps.setRoot(keccak256("alice root"));
        vm.expectRevert(SablePerps.QuantumModeOn.selector);
        perps.withdrawCollateral(alice, 1);
        vm.stopPrank();
    }

    function test_withdraw_positionCollateralIsNotFree() public {
        _open(alice, BTC, true, SIZE, COLL);
        assertEq(perps.freeCollateral(alice), 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.InsufficientFreeCollateral.selector, 0, 1));
        perps.withdrawCollateral(alice, 1);
    }

    function test_withdraw_keyed_reverts() public {
        _deposit(alice, 5e6);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.withdrawCollateral(alice, 1, 0, "");
        bytes32 r = keccak256("alice root");
        perps.setRoot(r);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        perps.withdrawCollateral(address(0), 1, 0, "");
        vm.expectRevert(SablePerps.ZeroAmount.selector);
        perps.withdrawCollateral(alice, 0, 0, "");
        vm.expectRevert(abi.encodeWithSelector(SablePerps.InsufficientFreeCollateral.selector, 5e6, 6e6));
        perps.withdrawCollateral(alice, 6e6, 0, "");
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, uint32(1024)));
        perps.withdrawCollateral(alice, 1, 1024, "");
        // a real verifier never accepts a junk signature; the leaf is not burned by the failed attempt
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(alice, 1, 7, new bytes(2500));
        vm.stopPrank();
        assertFalse(perps.isUsed(r, 7));
        assertEq(perps.freeCollateral(alice), 5e6);
    }

    // ================================================================== quantum mode bookkeeping (no signer)

    function test_setRoot() public {
        bytes32 r = keccak256("alice root");
        vm.expectEmit(address(perps));
        emit RootSet(alice, r);
        vm.prank(alice);
        perps.setRoot(r);
        assertEq(perps.rootOf(alice), r);
        assertEq(perps.rootOwner(r), alice);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.RootAlreadySet.selector);
        perps.setRoot(keccak256("other"));
        vm.stopPrank();
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, r));
        perps.setRoot(r);
        vm.prank(bob);
        vm.expectRevert(PqGuard.ZeroRoot.selector);
        perps.setRoot(bytes32(0));
    }

    function test_rotate_requiresRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.rotateRoot(keccak256("n"), 0, "", 1, "");
    }

    function test_exit_lifecycle_noSigner() public {
        bytes32 r = keccak256("alice root");
        _deposit(alice, 5e6);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.requestExit(carol);
        vm.prank(alice);
        perps.setRoot(r);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        perps.executeExit();
        uint64 unlockAt = uint64(block.timestamp) + 14 days;
        vm.expectEmit(address(perps));
        emit ExitRequested(alice, 1, carol, unlockAt, unlockAt + 7 days);
        vm.prank(alice);
        assertEq(perps.requestExit(carol), 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitLocked.selector, unlockAt));
        perps.executeExit();
        vm.warp(unlockAt);
        uint256 before = sats.balanceOf(carol);
        vm.expectEmit(address(perps));
        emit RootRetired(alice, r);
        vm.expectEmit(address(perps));
        emit ExitPayout(alice, carol, 5e6, true);
        vm.expectEmit(address(perps));
        emit ExitExecuted(alice, 1, carol);
        vm.prank(alice);
        perps.executeExit();
        assertEq(sats.balanceOf(carol) - before, 5e6);
        assertTrue(perps.closed(alice));
        assertTrue(perps.rootRetired(r));
        assertEq(perps.rootOf(alice), bytes32(0));
        assertEq(perps.freeCollateral(alice), 0);
    }

    function test_exit_expired() public {
        vm.startPrank(alice);
        perps.setRoot(keccak256("alice root"));
        perps.requestExit(alice);
        vm.warp(block.timestamp + 21 days);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitExpired.selector, uint64(block.timestamp)));
        perps.executeExit();
        vm.stopPrank();
    }

    function test_exit_blockedByOpenPositions_thenAllowedAfterClose() public {
        _open(alice, BTC, true, SIZE, COLL);
        vm.prank(alice);
        perps.setRoot(keccak256("alice root"));
        vm.prank(alice);
        perps.requestExit(alice); // requesting is allowed with positions open
        vm.warp(block.timestamp + 14 days);
        _pushPrices();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OpenPositions.selector, 1));
        perps.executeExit();
        // closing needs only the wallet
        _close(alice, BTC);
        uint256 free = perps.freeCollateral(alice);
        assertGt(free, 0);
        uint256 before = sats.balanceOf(alice);
        vm.prank(alice);
        perps.executeExit();
        assertEq(sats.balanceOf(alice) - before, free);
    }

    function test_exit_blockedByPendingOrders() public {
        _deposit(alice, 2e6);
        vm.startPrank(alice);
        perps.setRoot(keccak256("alice root"));
        perps.requestExit(alice);
        uint256 id = perps.requestOrder(BTC, true, SIZE, COLL, type(uint256).max, MIN_FEE, INC);
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.PendingOrders.selector, 1));
        perps.executeExit();
        perps.cancelOrder(id);
        perps.executeExit();
        vm.stopPrank();
        assertTrue(perps.closed(alice));
    }

    function test_closedAccount_cannotReopen() public {
        bytes32 r = _closeAccount(alice);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.setRoot(keccak256("fresh root"));
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.depositCollateral(1);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.requestOrder(BTC, true, SIZE, 1, 0, MIN_FEE, INC);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.requestExit(alice);
        vm.stopPrank();
        // the retired root can never be registered by anyone
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, r));
        perps.setRoot(r);
    }

    function test_cancelExit_requiresRoot() public {
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.cancelExit(alice, 1, 0, "");
    }

    // ================================================================== orders: request / cancel

    function test_requestOrder_escrowsAndEmits() public {
        _deposit(alice, 3e6);
        vm.expectEmit(address(perps));
        emit OrderRequested(0, alice, BTC, INC, true, SIZE, COLL, 123, 500);
        vm.prank(alice);
        uint256 id = perps.requestOrder(BTC, true, SIZE, COLL, 123, 500, INC);
        assertEq(id, 0);
        assertEq(perps.nextOrderId(), 1);
        assertEq(perps.pendingOrderCount(alice), 1);
        assertEq(perps.freeCollateral(alice), 3e6 - COLL - 500);
        SablePerps.Order memory o = views.getOrder(0);
        assertEq(o.account, alice);
        assertEq(o.requestTime, block.timestamp);
        assertEq(o.market, BTC);
        assertTrue(o.isLong);
        assertEq(uint8(o.kind), uint8(INC));
        assertEq(o.sizeDelta, SIZE);
        assertEq(o.collateralDelta, COLL);
        assertEq(o.acceptablePrice, 123);
        assertEq(o.executionFee, 500);
    }

    function test_requestOrder_reverts() public {
        _deposit(alice, 3e6);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.ExecutionFeeTooLow.selector, MIN_FEE));
        perps.requestOrder(BTC, true, SIZE, COLL, 0, MIN_FEE - 1, INC);
        vm.expectRevert(SablePerps.EmptyOrder.selector);
        perps.requestOrder(BTC, true, 0, 0, 0, MIN_FEE, INC);
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 7));
        perps.requestOrder(7, true, SIZE, COLL, 0, MIN_FEE, INC);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.BelowMinSize.selector, 1e18));
        perps.requestOrder(BTC, true, 1e18 - 1, COLL, 0, MIN_FEE, INC);
        vm.expectRevert(SablePerps.NoOpenPosition.selector);
        perps.requestOrder(BTC, true, 0, COLL, 0, MIN_FEE, INC);
        vm.expectRevert(SablePerps.NoOpenPosition.selector);
        perps.requestOrder(BTC, true, SIZE, 0, 0, MIN_FEE, DEC);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.InsufficientFreeCollateral.selector, 3e6, 3e6 + MIN_FEE));
        perps.requestOrder(BTC, true, SIZE, 3e6, 0, MIN_FEE, INC);
        vm.stopPrank();
        _open(alice, BTC, true, SIZE, COLL);
        vm.prank(alice);
        vm.expectRevert(SablePerps.SideMismatch.selector);
        perps.requestOrder(BTC, false, SIZE, COLL, 0, MIN_FEE, INC);
    }

    function test_cancelOrder() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, 0, INC);
        vm.prank(bob);
        vm.expectRevert(SablePerps.NotOrderOwner.selector);
        perps.cancelOrder(id);
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, alice, SablePerpsCalc.CancelReason.ByOwner);
        vm.prank(alice);
        perps.cancelOrder(id);
        assertEq(perps.freeCollateral(alice), 3e6);
        assertEq(perps.pendingOrderCount(alice), 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.UnknownOrder.selector, id));
        perps.cancelOrder(id);
        // a decrease order escrows (and refunds) only the execution fee
        _open(alice, BTC, true, SIZE, COLL);
        uint256 free = perps.freeCollateral(alice);
        _deposit(alice, MIN_FEE);
        id = _request(alice, BTC, true, SIZE, 5, 0, DEC);
        assertEq(perps.freeCollateral(alice), free);
        vm.prank(alice);
        perps.cancelOrder(id);
        assertEq(perps.freeCollateral(alice), free + MIN_FEE);
    }

    // ================================================================== execute: timing

    function test_execute_unknownOrder() public {
        vm.expectRevert(abi.encodeWithSelector(SablePerps.UnknownOrder.selector, 3));
        perps.executeOrder(3);
    }

    function test_execute_sameBlockFails() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _pushPrices(); // a round in the same block/second as the request is not newer than the request
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OrderNotYetExecutable.selector, id));
        perps.executeOrder(id);
        // later block but no new round yet: still not executable
        vm.warp(block.timestamp + 30);
        vm.roll(block.number + 5);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OrderNotYetExecutable.selector, id));
        perps.executeOrder(id);
        _pushPrices();
        _execute(id);
        assertEq(_pos(alice, BTC).size, SIZE);
    }

    function test_execute_expiredCancelsAndPaysKeeper() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        vm.warp(block.timestamp + 121);
        _pushPrices(); // fresh round but after requestTime + maxExecutionDelay
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, SablePerpsCalc.CancelReason.Expired);
        _execute(id);
        assertEq(sats.balanceOf(keeper), MIN_FEE);
        assertEq(perps.freeCollateral(alice), 3e6 - MIN_FEE);
        assertEq(perps.pendingOrderCount(alice), 0);
        assertEq(views.getOrder(id).account, address(0));
    }

    function test_execute_expiredWithoutNewRound() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        vm.warp(block.timestamp + 121);
        _execute(id);
        assertEq(perps.freeCollateral(alice), 3e6 - MIN_FEE);
    }

    function test_execute_frozenCancels() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _step(1);
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2); // sequencer down
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, SablePerpsCalc.CancelReason.MarketFrozen);
        _execute(id);
    }

    function test_execute_acceptablePrice_allDirections() public {
        uint256 p = _price(BTC);
        _deposit(alice, 10e6);
        // increase long: max price
        uint256 id = _request(alice, BTC, true, SIZE, COLL, p - 1, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.PriceOutsideAcceptable);
        // increase short: min price
        _deposit(bob, 10e6);
        id = _request(bob, BTC, false, SIZE, COLL, p + 1, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.PriceOutsideAcceptable);
        // open both at exactly the acceptable price
        id = _request(alice, BTC, true, SIZE, COLL, p, INC);
        _step(1);
        _execute(id);
        id = _request(bob, BTC, false, SIZE, COLL, p, INC);
        _step(1);
        _execute(id);
        // decrease long: min price; decrease short: max price
        id = _request(alice, BTC, true, SIZE, 0, p + 1, DEC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.PriceOutsideAcceptable);
        id = _request(bob, BTC, false, SIZE, 0, p - 1, DEC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.PriceOutsideAcceptable);
        assertEq(_pos(alice, BTC).size, SIZE);
        assertEq(_pos(bob, BTC).size, SIZE);
    }

    // ================================================================== execute: increase

    function test_open_long_btc() public {
        uint256 p = _price(BTC);
        uint256 n = PerpsMath.inverseNotional(SIZE, p);
        uint256 fee = PerpsMath.skewFee(n, 6, 20, 0, int256(SIZE), 1e24).fee;
        _deposit(alice, COLL + MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _step(1);
        uint256 reserve = (COLL - fee) * 9;
        vm.expectEmit(address(perps));
        emit PositionOpened(alice, BTC, true, SIZE, p, COLL - fee, reserve, fee);
        vm.expectEmit(address(perps));
        emit OrderExecuted(id, keeper, p);
        _execute(id);
        SablePerpsCalc.Position memory pos = _pos(alice, BTC);
        assertEq(pos.size, SIZE);
        assertEq(pos.entry, p);
        assertEq(pos.collateral, COLL - fee);
        assertEq(pos.reserve, reserve);
        assertTrue(pos.isLong);
        assertEq(pool.reserved(), reserve);
        assertEq(perps.openPositionCount(alice), 1);
        assertEq(perps.totalOpenPositions(), 1);
        assertEq(sats.balanceOf(keeper), MIN_FEE);
        // fee split 60 / 10 / 30
        (uint256 lpS, uint256 insS, uint256 protS) = PerpsMath.feeSplit(fee);
        assertEq(sats.balanceOf(address(fc)), protS);
        assertEq(pool.insuranceAssets(), insS);
        assertEq(pool.totalAssets(), LP_ASSETS + lpS);
        assertEq(protS, fee * 3000 / 10_000);
        _assertCustody(_accts());
    }

    function test_open_short_stock_andAggregates() public {
        uint256 p = _price(NVDA);
        _open(bob, NVDA, false, 10e18, 2e6);
        SablePerpsCalc.Position memory pos = _pos(bob, NVDA);
        assertFalse(pos.isLong);
        assertEq(pos.entry, p);
        IPerpsAggregates.MarketAggregate[] memory ms = perps.marketAggregates();
        assertEq(ms.length, 2);
        assertFalse(ms[NVDA].inverse);
        assertEq(ms[NVDA].price, p);
        assertEq(ms[NVDA].shortSide.totalSize, 10e18);
        assertEq(ms[NVDA].shortSide.entryAcc, 10e18 * p);
        assertEq(ms[NVDA].shortSide.collateral, pos.collateral);
        assertEq(ms[NVDA].shortSide.reserve, pos.reserve);
        assertEq(ms[NVDA].longSide.totalSize, 0);
        assertEq(ms[BTC].price, 0); // no open interest: no price read
        IPerpsAggregates.MarketAggregate[] memory vs = views.marketAggregates();
        assertEq(vs[NVDA].shortSide.totalSize, 10e18);
        (uint256 l, uint256 s, int256 k) = views.openInterest(NVDA);
        assertEq(l, 0);
        assertEq(s, 10e18);
        assertEq(k, -10e18);
    }

    function test_increase_averageEntry_and_collateralAdd() public {
        _open(alice, BTC, true, SIZE, COLL);
        uint256 e0 = _price(BTC);
        _setBtc(110_000e8);
        uint256 p1 = _price(BTC);
        _deposit(alice, COLL + MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _step(1);
        uint256 expEntry = SablePerpsEntry.averageEntry(true, true, SIZE, e0, SIZE, p1);
        vm.expectEmit(true, true, false, false, address(perps));
        emit PositionIncreased(alice, BTC, SIZE, p1, 2 * SIZE, expEntry, 0, 0, 0);
        _execute(id);
        SablePerpsCalc.Position memory pos = _pos(alice, BTC);
        assertEq(pos.size, 2 * SIZE);
        assertEq(pos.entry, expEntry);
        assertGt(pos.entry, e0);
        assertLt(pos.entry, p1);
        // inverse harmonic mean keeps the pnl: entry = 2 / (1/e0 + 1/p1), rounded up for a long
        assertEq(pos.entry, Math.mulDiv(2 * e0, p1, e0 + p1, Math.Rounding.Ceil));
        // collateral-only increase (size 0)
        uint256 c0 = pos.collateral;
        _deposit(alice, 5e5 + MIN_FEE);
        _trade(alice, BTC, true, 0, 5e5, INC);
        pos = _pos(alice, BTC);
        assertEq(pos.size, 2 * SIZE);
        assertEq(pos.entry, expEntry);
        assertApproxEqAbs(pos.collateral, c0 + 5e5, 10); // minus funding/borrow over 2 s
        assertEq(pos.reserve, pos.collateral * 9);
        _assertCustody(_accts());
    }

    function test_averageEntry_linear_roundsAgainstTrader() public pure {
        assertEq(SablePerpsEntry.averageEntry(false, true, 1, 10, 2, 11), 11); // (10 + 22) / 3 = 10.67 -> 11
        assertEq(SablePerpsEntry.averageEntry(false, false, 1, 10, 2, 11), 10); // -> 10
        assertEq(SablePerpsEntry.averageEntry(true, true, 1, 10, 1, 30), 15); // 2*10*30/40 = 15 exact
        assertEq(SablePerpsEntry.averageEntry(true, false, 1, 10, 2, 11), 10); // 3*110/32 = 10.3 -> 10
        assertEq(SablePerpsEntry.averageEntry(true, true, 1, 10, 2, 11), 11);
    }

    function test_averageEntry_reverts() public {
        SablePerpsEntryHarness hh = new SablePerpsEntryHarness();
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        hh.avg(false, true, 1, 0, 1, 1);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        hh.avg(false, true, 1, 1, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroSize.selector);
        hh.avg(false, true, 0, 1, 0, 1);
    }

    function test_increase_cancels_marketNotOpen_configCloseOnly() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        vm.prank(gov);
        rc.setCloseOnly(BTC, true);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.MarketNotOpen);
        assertEq(perps.freeCollateral(alice), 3e6 - MIN_FEE);
    }

    function test_increase_cancels_marketClosedHours() public {
        vm.warp(MONDAY + 22 hours); // after the 21:00 close
        _pushPrices();
        _deposit(alice, 3e6);
        uint256 id = _request(alice, NVDA, true, 10e18, COLL, type(uint256).max, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.MarketNotOpen);
    }

    function test_increase_cancels_noPosition_sideFlip() public {
        _deposit(alice, 10e6);
        uint256 longId = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        uint256 shortId = _request(alice, BTC, false, SIZE, COLL, 0, INC);
        _step(1);
        _execute(longId);
        _expectCancel(shortId, SablePerpsCalc.CancelReason.NoPosition);
        // collateral add for a position that was closed in between
        _deposit(alice, 2e6);
        uint256 addId = _request(alice, BTC, true, 0, 1e5, type(uint256).max, INC);
        uint256 closeId = _request(alice, BTC, true, SIZE, 0, 0, DEC);
        _step(1);
        _execute(closeId);
        _expectCancel(addId, SablePerpsCalc.CancelReason.NoPosition);
    }

    function test_increase_cancels_belowMinSize_afterParamChange() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, 2e18, COLL, type(uint256).max, INC);
        ISableRiskConfig.MarketParams memory p = btcParams();
        p.minSize = 5e18;
        _setParams(BTC, p);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.BelowMinSize);
    }

    function test_increase_cancels_oiCap_andHalvedWhenSingleSource() public {
        ISableRiskConfig.MarketParams memory p = btcParams();
        p.oiCapLong = 3 * SIZE;
        _setParams(BTC, p);
        _open(alice, BTC, true, 2 * SIZE, 2e6);
        _deposit(bob, 5e6);
        uint256 id = _request(bob, BTC, true, SIZE + 1, COLL, type(uint256).max, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.OiCapExceeded);
        // exactly at the cap is fine
        _trade(bob, BTC, true, SIZE, COLL, INC);
        assertEq(_pos(bob, BTC).size, SIZE);
        // single-source: remove the secondary feed -> cap halves to 1.5 * SIZE < current OI
        vm.prank(gov);
        rc.setOracleConfig(BTC, inverseCfg(address(btcFeed), address(0)));
        assertTrue(oracle.isSingleSource(BTC));
        _deposit(carol, 5e6);
        uint256 id2 = _request(carol, BTC, true, 1e18, COLL, type(uint256).max, INC);
        _step(1);
        _expectCancel(id2, SablePerpsCalc.CancelReason.OiCapExceeded);
        // the short side (cap 1e26 / 2) still opens
        _trade(carol, BTC, false, SIZE, COLL, INC);
        assertEq(_pos(carol, BTC).size, SIZE);
    }

    function test_increase_cancels_blockNotionalCap() public {
        ISableRiskConfig.MarketParams memory p = btcParams();
        uint256 n = PerpsMath.inverseNotional(SIZE, _price(BTC));
        p.perBlockNotionalCapSats = n + n / 2;
        _setParams(BTC, p);
        _deposit(alice, 10e6);
        uint256 a = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        uint256 b = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _step(1);
        _execute(a);
        _expectCancel(b, SablePerpsCalc.CancelReason.BlockNotionalCapExceeded); // same block
        // a later block resets the per-block counter
        uint256 c = _request(alice, BTC, true, SIZE, COLL, type(uint256).max, INC);
        _step(1);
        _execute(c);
        assertEq(_pos(alice, BTC).size, 2 * SIZE);
    }

    function test_increase_cancels_leverage() public {
        // 20x max: 1e7 sats notional needs > 5e5 collateral after fees
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, 5e5, type(uint256).max, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.LeverageExceeded);
        id = _request(alice, BTC, true, SIZE, 5e5 + 7000, type(uint256).max, INC);
        _step(1);
        _execute(id);
        assertEq(_pos(alice, BTC).size, SIZE);
    }

    function test_increase_cancels_insufficientCollateral() public {
        _deposit(alice, 3e6);
        uint256 id = _request(alice, BTC, true, SIZE, 1000, type(uint256).max, INC); // fee ~6,200 > 1,000
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.InsufficientCollateral);
    }

    function test_increase_cancels_utilisation() public {
        // reserve = 9 x collateral; 80% of 1e11 = 8e10 -> collateral above ~8.9e9 is rejected
        _mint(alice, 1e10);
        _deposit(alice, 1e10);
        uint256 id = _request(alice, BTC, true, SIZE, 9e9, type(uint256).max, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.UtilisationExceeded);
        id = _request(alice, BTC, true, SIZE, 8e9, type(uint256).max, INC);
        _step(1);
        _execute(id);
        assertLe(pool.reserved() * 10_000, pool.totalAssets() * 8000);
        // a collateral-only add that would exceed utilisation keeps the old reserve instead of failing
        uint256 r0 = _pos(alice, BTC).reserve;
        _trade(alice, BTC, true, 0, 9e8, INC);
        SablePerpsCalc.Position memory pos = _pos(alice, BTC);
        assertEq(pos.reserve, r0);
        assertGt(pos.collateral, 8e9);
    }

    function test_increase_cancels_liquidatableAfter() public {
        // An existing position deep in loss: adding size at max leverage of the new collateral leaves equity below
        // maintenance (leverage is checked on collateral, health on equity incl. the unrealised loss).
        _open(alice, BTC, true, 19 * SIZE, 1.02e7);
        _setBtc(95_900e8);
        assertTrue(views.isLiquidatable(alice, BTC));
        _deposit(alice, 1e4 + MIN_FEE);
        uint256 id = _request(alice, BTC, true, 1e18, 1e4, type(uint256).max, INC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.Liquidatable);
    }

    // ================================================================== execute: decrease

    function test_partialDecrease_realisesProfit() public {
        _open(alice, BTC, true, 2 * SIZE, 2e6);
        SablePerpsCalc.Position memory p0 = _pos(alice, BTC);
        _setBtc(110_000e8);
        uint256 p1 = _price(BTC);
        _deposit(alice, MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE, 0, 0, DEC);
        _step(1);
        int256 pnl = PerpsMath.inversePnl(true, SIZE, p0.entry, p1);
        uint256 lpBefore = pool.totalAssets();
        vm.expectEmit(true, true, false, false, address(perps));
        emit PositionDecreased(alice, BTC, SIZE, p1, pnl, 0, 0, SIZE, 0, 0);
        _execute(id);
        SablePerpsCalc.Position memory p = _pos(alice, BTC);
        assertEq(p.size, SIZE);
        assertEq(p.entry, p0.entry);
        assertGt(p.collateral, p0.collateral); // profit stays in the position
        assertLe(p.reserve, p0.reserve - p0.reserve / 2);
        assertLt(pool.totalAssets(), lpBefore); // pool paid the profit
        _assertCustody(_accts());
    }

    function test_partialDecrease_belowMinSizeClosesFully() public {
        _open(alice, BTC, true, SIZE, COLL);
        _deposit(alice, MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE - 1e17, 0, 0, DEC); // would leave 0.1 USD < minSize 1 USD
        _step(1);
        vm.expectEmit(true, true, false, false, address(perps));
        emit PositionClosed(alice, BTC, 0, 0, 0, 0);
        _execute(id);
        assertEq(_pos(alice, BTC).size, 0);
        assertEq(perps.openPositionCount(alice), 0);
        assertEq(perps.totalOpenPositions(), 0);
        assertEq(pool.reserved(), 0);
    }

    function test_decrease_oversizedRequestClosesFully() public {
        _open(alice, BTC, true, SIZE, COLL);
        _deposit(alice, MIN_FEE);
        _trade(alice, BTC, true, 10 * SIZE, 0, DEC);
        assertEq(_pos(alice, BTC).size, 0);
    }

    function test_collateralWithdrawal_fromPosition() public {
        _open(alice, BTC, true, SIZE, 3e6);
        SablePerpsCalc.Position memory p0 = _pos(alice, BTC);
        _deposit(alice, MIN_FEE);
        _trade(alice, BTC, true, 0, 1e6, DEC);
        SablePerpsCalc.Position memory p = _pos(alice, BTC);
        assertEq(p.size, SIZE);
        assertEq(perps.freeCollateral(alice), 1e6);
        assertApproxEqAbs(p.collateral, p0.collateral - 1e6, 10);
        assertEq(p.reserve, p.collateral * 9);
        _assertCustody(_accts());
    }

    function test_decrease_cancels_leverage_insufficient_liquidatable() public {
        _open(alice, BTC, true, SIZE, 1e6);
        _deposit(alice, 3 * MIN_FEE);
        // remove more than leaves 20x
        uint256 id = _request(alice, BTC, true, 0, 6e5, 0, DEC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.LeverageExceeded);
        // remove more than there is
        id = _request(alice, BTC, true, 0, 2e6, 0, DEC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.InsufficientCollateral);
        // collateral out within leverage (checked on collateral) but leaving equity below maintenance after a loss
        _setBtc(92_300e8);
        id = _request(alice, BTC, true, 0, 1e5, 0, DEC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.Liquidatable);
    }

    function test_decrease_cancels_noPosition() public {
        _open(alice, BTC, true, SIZE, COLL);
        _deposit(alice, MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE, 0, 0, DEC);
        _setBtc(90_000e8); // -10% at 10x: liquidatable
        vm.prank(liquidator);
        perps.liquidate(alice, BTC);
        _step(1);
        _expectCancel(id, SablePerpsCalc.CancelReason.NoPosition);
    }

    function test_decrease_allowedWhenCloseOnly_blockedWhenFrozen() public {
        _open(alice, BTC, true, SIZE, COLL);
        vm.prank(gov);
        rc.setCloseOnly(BTC, true);
        _deposit(alice, 2 * MIN_FEE);
        uint256 id = _request(alice, BTC, true, SIZE / 2, 0, 0, DEC);
        _step(1);
        _execute(id);
        assertEq(_pos(alice, BTC).size, SIZE / 2);
        id = _request(alice, BTC, true, SIZE / 2, 0, 0, DEC);
        _step(1);
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2);
        _expectCancel(id, SablePerpsCalc.CancelReason.MarketFrozen);
    }

    function test_close_loss_paysPoolAndProfitIsCapped() public {
        _open(alice, BTC, true, SIZE, COLL);
        _setBtc(97_000e8);
        uint256 lpBefore = pool.totalAssets();
        _close(alice, BTC);
        assertGt(pool.totalAssets(), lpBefore); // trader loss + fees
        assertLt(perps.freeCollateral(alice), COLL);
        // a short gaining more than 9x collateral is capped at the reserve
        _open(bob, BTC, false, 19 * SIZE, 1.02e7);
        SablePerpsCalc.Position memory p = _pos(bob, BTC);
        _setBtc(60_000e8); // a 40% gap trips the circuit breaker: close-only, decreases still execute
        _deposit(bob, MIN_FEE);
        uint256 id = _request(bob, BTC, false, 19 * SIZE, 0, type(uint256).max, DEC);
        _step(1);
        vm.expectEmit(true, true, false, false, address(perps));
        emit PositionClosed(bob, BTC, 0, int256(p.reserve), 0, 0);
        _execute(id);
        assertLe(perps.freeCollateral(bob), p.collateral + p.reserve);
        _assertCustody(_accts());
    }

    // ================================================================== liquidation

    function test_liquidate_reverts() public {
        vm.expectRevert(SablePerps.NoOpenPosition.selector);
        perps.liquidate(alice, BTC);
        _open(alice, BTC, true, SIZE, COLL);
        vm.expectRevert(SablePerps.NotLiquidatable.selector);
        perps.liquidate(alice, BTC);
        _setBtc(90_000e8);
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2); // frozen
        vm.expectRevert(abi.encodeWithSelector(SablePerps.LiquidationsPaused.selector, BTC));
        perps.liquidate(alice, BTC);
    }

    function test_liquidate_pausedWhenMarketClosedAndStale() public {
        _open(alice, NVDA, true, 10e18, 2e6);
        // Saturday: market closed; stock feed silent for > heartbeat + grace -> liquidations paused
        vm.warp(MONDAY + 5 days + 12 hours);
        btcFeed.push(btcUsd);
        btcFeed2.push(btcUsd);
        stkFeed.pushAt(stkUsd / 2, MONDAY + 4 days + 20 hours);
        stkFeed2.pushAt(stkUsd / 2, MONDAY + 4 days + 20 hours);
        vm.warp(MONDAY + 6 days + 12 hours);
        btcFeed.push(btcUsd);
        btcFeed2.push(btcUsd);
        ISableOracle.PriceData memory pd = oracle.getPrice(NVDA);
        assertFalse(pd.liquidationsAllowed);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.LiquidationsPaused.selector, NVDA));
        perps.liquidate(alice, NVDA);
    }

    function test_liquidate_long() public {
        _open(alice, BTC, true, SIZE, COLL);
        SablePerpsCalc.Position memory p = _pos(alice, BTC);
        (,,, uint256 liqPrice,) = views.positionHealth(alice, BTC);
        // just above the liquidation price: not liquidatable
        _setBtc(int256((liqPrice + 1e19) / 1e10));
        vm.expectRevert(SablePerps.NotLiquidatable.selector);
        perps.liquidate(alice, BTC);
        _setBtc(int256(liqPrice / 1e10));
        uint256 price = _price(BTC);
        assertTrue(views.isLiquidatable(alice, BTC));
        (PerpsMath.PositionHealth memory h, int256 f, uint256 b,,) = views.positionHealth(alice, BTC);
        PerpsMath.LiquidationSplit memory s = PerpsMath.liquidationSplit(
            p.collateral, PerpsMath.cappedPnl(h.pnl, p.reserve), f, b, h.closeFee, h.notional, 50
        );
        uint256 lpBefore = pool.totalAssets();
        vm.expectEmit(address(perps));
        emit Liquidated(alice, BTC, liquidator, price, SIZE, h.pnl, s.liquidatorReward, s.toPool, s.badDebt);
        vm.prank(liquidator);
        perps.liquidate(alice, BTC);
        assertEq(sats.balanceOf(liquidator), s.liquidatorReward);
        assertGt(s.liquidatorReward, 0);
        assertEq(_pos(alice, BTC).size, 0);
        assertEq(perps.openPositionCount(alice), 0);
        assertEq(pool.reserved(), 0);
        assertGt(pool.totalAssets(), lpBefore);
        assertEq(perps.freeCollateral(alice), 0); // the trader gets nothing back
        _assertCustody(_accts());
    }

    function test_liquidate_badDebt_onGap() public {
        _open(alice, BTC, true, 19 * SIZE, 1.02e7);
        uint256 c = _pos(alice, BTC).collateral;
        _setBtc(91_000e8); // -9% at ~19x: equity far below zero
        (PerpsMath.PositionHealth memory h,,,,) = views.positionHealth(alice, BTC);
        assertLt(h.equity, 0);
        uint256 lpBefore = pool.totalAssets() + pool.insuranceAssets();
        vm.recordLogs();
        vm.prank(liquidator);
        perps.liquidate(alice, BTC);
        assertEq(sats.balanceOf(liquidator), 0); // nothing left for the liquidator
        // the whole collateral goes to the pool; the uncollectable loss beyond it is the bad debt
        assertApproxEqAbs(pool.totalAssets() + pool.insuranceAssets(), lpBefore + c, 2);
        assertEq(pool.reserved(), 0);
        _assertCustody(_accts());
    }

    function test_liquidate_short_andFundingShortfallCovered() public {
        // Max funding, all OI on the long side: longs pay; a short-only receiver is a different account.
        _setGlobal(ISableRiskConfig.GlobalParam.FundingK, 1e12);
        _setGlobal(ISableRiskConfig.GlobalParam.FundingMaxRate, 1e12);
        _open(alice, BTC, true, 19 * SIZE, 1.02e7); // payer
        _open(bob, BTC, false, SIZE, 1e6); // receiver
        // skewScale = the net skew -> rate = K = max = 1e-6/s of notional; ~1.9e8 sats notional pays ~190 sats/s, so
        // ~1e7 collateral is gone after ~15 h at a fixed price
        ISableRiskConfig.MarketParams memory mp = btcParams();
        mp.skewScale = 18 * SIZE;
        _setParams(BTC, mp);
        for (uint256 i = 0; i < 18; i++) {
            _step(3600);
            perps.pokeFunding(BTC);
        }
        (PerpsMath.PositionHealth memory h, int256 f,,,) = views.positionHealth(alice, BTC);
        assertTrue(h.liquidatable);
        assertGt(f, int256(_pos(alice, BTC).collateral));
        uint256 insBefore = pool.insuranceAssets();
        vm.expectEmit(true, true, false, false, address(perps));
        emit FundingShortfall(alice, BTC, 0, 0);
        vm.prank(liquidator);
        perps.liquidate(alice, BTC);
        assertLt(pool.insuranceAssets(), insBefore, "insurance covered the funding shortfall");
        // the receiver can still be paid in full
        uint256 before = perps.freeCollateral(bob);
        _close(bob, BTC);
        assertGt(perps.freeCollateral(bob) - before, 1e6);
        _assertCustody(_accts());
    }

    // ================================================================== funding

    function test_pokeFunding() public {
        vm.expectRevert(abi.encodeWithSelector(ISableRiskConfig.UnknownMarket.selector, 9));
        perps.pokeFunding(9);
        perps.pokeFunding(BTC); // first touch initialises
        SablePerps.MarketState memory s = views.getMarketState(BTC);
        assertEq(s.lastAccrual, block.timestamp);
        assertTrue(s.inverse);
        _open(alice, BTC, true, SIZE, COLL);
        _step(3600);
        (SablePerpsCalc.MarketIn memory m, int256 rate) = views.marketView(BTC);
        assertGt(rate, 0);
        vm.expectEmit(true, false, false, false, address(perps));
        emit FundingUpdated(BTC, rate, m.fundingIndex, m.borrowIndex);
        perps.pokeFunding(BTC);
        s = views.getMarketState(BTC);
        assertEq(s.fundingIndex, m.fundingIndex);
        assertEq(s.borrowIndex, m.borrowIndex);
        assertGt(perps.poolFundingE36(), 0);
        seq.setRaw(2, 1, block.timestamp, block.timestamp, 2);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.MarketFrozen.selector, BTC));
        perps.pokeFunding(BTC);
    }

    function test_funding_zeroSum_andDustToPool() public {
        _open(alice, BTC, true, 3 * SIZE, 2e6); // longs pay
        _open(bob, BTC, false, SIZE, 2e6); // shorts receive
        for (uint256 i = 0; i < 5; i++) {
            _step(3600);
            perps.pokeFunding(BTC);
        }
        _close(alice, BTC);
        _close(bob, BTC);
        assertGt(perps.fundingSentToPool(), 0, "imbalance share sent");
        assertEq(perps.totalOpenPositions(), 0);
        assertEq(perps.fundingFloat(), 0, "all funding (incl. dust) settled to the pool");
        // pool received at least the exact imbalance share
        assertGe(perps.fundingSentToPool() * 1e36, uint256(perps.poolFundingE36()));
        _assertCustody(_accts());
    }

    function test_funding_flushOnlyFromPositiveFloat() public {
        _open(alice, BTC, true, 3 * SIZE, 2e6);
        _step(3600);
        perps.pokeFunding(BTC);
        // nobody settled yet: float is 0, nothing can be sent
        assertEq(perps.fundingFloat(), 0);
        assertEq(perps.fundingSentToPool(), 0);
    }

    // ================================================================== views

    function test_views_positionHealth_reverts_andProjects() public {
        vm.expectRevert(SablePerpsViews.NoOpenPosition.selector);
        views.positionHealth(alice, BTC);
        _open(alice, BTC, true, SIZE, COLL);
        (PerpsMath.PositionHealth memory h0, int256 f0, uint256 b0, uint256 liq, uint256 price) =
            views.positionHealth(alice, BTC);
        assertEq(f0, 0);
        assertEq(b0, 0);
        assertEq(price, _price(BTC));
        assertFalse(h0.liquidatable);
        SablePerpsCalc.Position memory p = _pos(alice, BTC);
        assertEq(liq, PerpsMath.liquidationPrice(true, true, SIZE, p.entry, int256(p.collateral), 6, 100));
        vm.warp(block.timestamp + 1 days);
        _pushPrices();
        (, int256 f1, uint256 b1,,) = views.positionHealth(alice, BTC);
        assertGt(f1, 0);
        assertGt(b1, 0);
        // the projection equals what an accrual then writes
        (SablePerpsCalc.MarketIn memory m,) = views.marketView(BTC);
        perps.pokeFunding(BTC);
        SablePerps.MarketState memory s = views.getMarketState(BTC);
        assertEq(s.fundingIndex, m.fundingIndex);
        assertEq(s.borrowIndex, m.borrowIndex);
    }

    function test_views_marketView_untouchedMarket() public view {
        (SablePerpsCalc.MarketIn memory m, int256 rate) = views.marketView(NVDA);
        assertFalse(m.inverse);
        assertEq(m.price, _price(NVDA));
        assertEq(rate, 0);
    }

    function test_views_digests() public {
        bytes32 r = keccak256("alice root");
        vm.prank(alice);
        perps.setRoot(r);
        assertEq(
            views.marginWithdrawDigest(alice, address(sats), bob, 5, 3),
            keccak256(
                abi.encode(
                    keccak256("sablehold/v1/margin-withdraw"),
                    block.chainid,
                    address(perps),
                    alice,
                    r,
                    address(sats),
                    bob,
                    uint256(5),
                    uint256(3)
                )
            )
        );
        assertEq(
            views.marginRotateDigest(alice, r, bytes32(uint256(7))),
            keccak256(
                abi.encode(
                    keccak256("sablehold/v1/margin-rotate"),
                    block.chainid,
                    address(perps),
                    alice,
                    r,
                    bytes32(uint256(7))
                )
            )
        );
        assertEq(
            views.marginCancelDigest(alice, 2),
            keccak256(abi.encode(keccak256("sablehold/v1/margin-cancel"), block.chainid, address(perps), alice, r, 2))
        );
    }

    function test_views_getterRevertBubbles() public {
        SablePerpsViews bad = new SablePerpsViews(perps);
        vm.mockCallRevert(
            address(perps), abi.encodeCall(perps.orders, (5)), abi.encodeWithSignature("Error(string)", "x")
        );
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "x"));
        bad.getOrder(5);
    }

    function test_calc_quotesMatchExecution() public {
        _open(alice, BTC, true, SIZE, COLL);
        SablePerpsCalc.Position memory p = _pos(alice, BTC);
        (SablePerpsCalc.MarketIn memory m,) = views.marketView(BTC);
        SablePerpsCalc.DecreaseOut memory q = calc.decrease(m, p, SIZE, 0);
        assertEq(uint8(q.reason), 0);
        assertEq(q.nw.size, 0);
        assertEq(q.flow.release, p.reserve);
        SablePerpsCalc.LiquidationOut memory l = calc.liquidation(m, p);
        assertFalse(l.liquidatable);
        assertEq(calc.minSize(BTC), 1e18);
        assertEq(calc.entryAcc(true, p), PerpsMath.inverseEntryAcc(true, p.size, p.entry));
        (int256 f, uint256 b) = calc.owed(p, p.fundingIndex, p.borrowIndex);
        assertEq(f, 0);
        assertEq(b, 0);
    }

    // ================================================================== helpers

    function _expectCancel(uint256 id, SablePerpsCalc.CancelReason reason) internal {
        SablePerps.Order memory o = views.getOrder(id);
        uint256 free = perps.freeCollateral(o.account);
        uint256 kb = sats.balanceOf(keeper);
        vm.expectEmit(address(perps));
        emit OrderCancelled(id, keeper, reason);
        _execute(id);
        assertEq(sats.balanceOf(keeper) - kb, o.executionFee, "keeper paid");
        uint256 refund = o.kind == INC ? o.collateralDelta : 0;
        assertEq(perps.freeCollateral(o.account) - free, refund, "collateral refunded");
    }

    /// Registers a placeholder root (setRoot verifies nothing), exits and returns the retired root.
    function _closeAccount(address who) internal returns (bytes32 r) {
        r = keccak256(abi.encode("root", who));
        vm.startPrank(who);
        perps.setRoot(r);
        perps.requestExit(who);
        vm.warp(block.timestamp + 14 days);
        perps.executeExit();
        vm.stopPrank();
        _pushPrices();
    }
}

contract SablePerpsEntryHarness {
    function avg(bool inverse, bool isLong, uint256 s0, uint256 e0, uint256 d, uint256 p)
        external
        pure
        returns (uint256)
    {
        return SablePerpsEntry.averageEntry(inverse, isLong, s0, e0, d, p);
    }
}
