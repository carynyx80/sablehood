// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PerpsFixtures} from "./PerpsFixtures.sol";
import {MockSats} from "./mocks/MockSats.sol";
import {MockPerps} from "./mocks/MockPerps.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {ISablePool} from "../../src/perps/interfaces/ISablePool.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {IPerpsAggregates} from "../../src/perps/interfaces/IPerpsAggregates.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract SablePoolTest is PerpsFixtures {
    MockSats internal sats;
    SableRiskConfig internal rc;
    SablePool internal pool;
    MockPerps internal perps;
    address internal gov = makeAddr("governor");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal eve = makeAddr("eve");

    event Deposit(address indexed caller, address indexed receiver, uint256 assets, uint256 shares);
    event WithdrawalRequested(uint256 indexed id, address indexed owner, uint256 shares, uint256 unlockTime);
    event WithdrawalCancelled(uint256 indexed id, address indexed owner, uint256 shares);
    event WithdrawalClaimed(uint256 indexed id, address indexed owner, uint256 sharesBurned, uint256 assets);
    event PerpsSet(address indexed perps);
    event Reserved(uint256 amount, uint256 reservedAfter);
    event Released(uint256 amount, uint256 reservedAfter);
    event ProfitPaid(uint256 released, uint256 profit);
    event Inflow(ISablePool.InflowKind indexed kind, uint256 toLp, uint256 toInsurance);
    event BadDebtCovered(uint256 requested, uint256 fromInsurance, uint256 fromLp, uint256 uncovered);
    event DonationAbsorbed(uint256 amount);

    function setUp() public {
        sats = new MockSats();
        rc = new SableRiskConfig(gov);
        pool = new SablePool(IERC20(address(sats)), rc, "Sablehold LP", "sLP");
        perps = new MockPerps(ISablePool(address(pool)), IERC20(address(sats)));
        pool.setPerps(address(perps));
        for (uint256 i = 0; i < 3; i++) {
            address u = [alice, bob, eve][i];
            sats.mint(u, 1e12);
            vm.prank(u);
            sats.approve(address(pool), type(uint256).max);
        }
        sats.mint(address(perps), 1e12);
    }

    function _deposit(address who, uint256 amt) internal returns (uint256) {
        vm.prank(who);
        return pool.deposit(amt, who);
    }

    function _request(address who, uint256 shares) internal returns (uint256) {
        vm.prank(who);
        return pool.requestWithdrawal(shares);
    }

    function _claim(address who, uint256 id) internal returns (uint256) {
        vm.prank(who);
        return pool.claimWithdrawal(id);
    }

    // ------------------------------------------------------------------ construction / wiring

    function test_constructor() public {
        assertEq(pool.name(), "Sablehold LP");
        assertEq(pool.symbol(), "sLP");
        assertEq(pool.decimals(), 8);
        assertEq(pool.asset(), address(sats));
        assertEq(pool.deployer(), address(this));
        vm.expectRevert(ISablePool.ZeroAddress.selector);
        new SablePool(IERC20(address(0)), rc, "a", "b");
        vm.expectRevert(ISablePool.ZeroAddress.selector);
        new SablePool(IERC20(address(sats)), ISableRiskConfig(address(0)), "a", "b");
    }

    function test_setPerps_onceByDeployer() public {
        SablePool p2 = new SablePool(IERC20(address(sats)), rc, "a", "b");
        vm.prank(eve);
        vm.expectRevert(ISablePool.NotDeployer.selector);
        p2.setPerps(eve);
        vm.expectRevert(ISablePool.ZeroAddress.selector);
        p2.setPerps(address(0));
        vm.expectEmit(true, false, false, false, address(p2));
        emit PerpsSet(address(perps));
        p2.setPerps(address(perps));
        vm.expectRevert(ISablePool.PerpsAlreadySet.selector);
        p2.setPerps(eve);
        // Hooks before wiring are unusable.
        SablePool p3 = new SablePool(IERC20(address(sats)), rc, "a", "b");
        vm.expectRevert(ISablePool.NotPerps.selector);
        p3.reserve(1);
        assertEq(p3.unrealisedTraderPnl(), 0);
    }

    function test_hooks_onlyPerps() public {
        vm.startPrank(eve);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.reserve(1);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.release(1);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.payProfit(1, 1);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.recordInflow(ISablePool.InflowKind.TradingFees, 1, 0);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.coverBadDebt(1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ deposit

    function test_deposit_firstAndAtNav() public {
        vm.expectEmit(true, true, false, true, address(pool));
        emit Deposit(alice, alice, 1e9, 1e9);
        uint256 s1 = _deposit(alice, 1e9);
        assertEq(s1, 1e9);
        assertEq(pool.totalAssets(), 1e9);
        assertEq(pool.nav(), 1e9);
        // Pool earns 1e8 of fees: NAV per share rises 10%.
        perps.sendInflow(ISablePool.InflowKind.TradingFees, 1e8, 0);
        uint256 s2 = _deposit(bob, 1.1e9);
        assertApproxEqAbs(s2, 1e9, 1);
        assertLe(s2, 1e9);
        assertEq(sats.balanceOf(address(pool)), 1e9 + 1e8 + 1.1e9);
    }

    function test_deposit_reverts() public {
        vm.prank(alice);
        vm.expectRevert(ISablePool.ZeroAmount.selector);
        pool.deposit(0, alice);
        vm.prank(alice);
        vm.expectRevert(ISablePool.ZeroAddress.selector);
        pool.deposit(1, address(0));
    }

    // ------------------------------------------------------------------ withdrawal queue

    function test_withdrawal_cooldownAndClaim() public {
        uint256 shares = _deposit(alice, 1e9);
        uint256 unlock = block.timestamp + 48 hours;
        vm.expectEmit(true, true, false, true, address(pool));
        emit WithdrawalRequested(0, alice, shares, unlock);
        uint256 id = _request(alice, shares);
        assertEq(pool.balanceOf(alice), 0);
        assertEq(pool.balanceOf(address(pool)), shares, "escrowed");
        assertEq(pool.requestCount(), 1);
        assertEq(pool.withdrawalRequest(id).unlockTime, unlock);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ISablePool.StillLocked.selector, unlock));
        pool.claimWithdrawal(id);
        vm.warp(unlock - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ISablePool.StillLocked.selector, unlock));
        pool.claimWithdrawal(id);
        vm.warp(unlock);
        uint256 before = sats.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(pool));
        emit WithdrawalClaimed(id, alice, shares, 1e9);
        uint256 got = _claim(alice, id);
        assertEq(got, 1e9);
        assertEq(sats.balanceOf(alice) - before, 1e9);
        assertEq(pool.totalSupply(), 0);
        assertEq(pool.totalAssets(), 0);
        vm.prank(alice);
        vm.expectRevert(ISablePool.NothingClaimable.selector);
        pool.claimWithdrawal(id);
    }

    function test_withdrawal_ownershipAndUnknown() public {
        uint256 shares = _deposit(alice, 1e9);
        uint256 id = _request(alice, shares);
        vm.warp(block.timestamp + 48 hours);
        vm.prank(bob);
        vm.expectRevert(ISablePool.NotRequestOwner.selector);
        pool.claimWithdrawal(id);
        vm.prank(bob);
        vm.expectRevert(ISablePool.NotRequestOwner.selector);
        pool.cancelWithdrawal(id);
        vm.prank(alice);
        vm.expectRevert(ISablePool.UnknownRequest.selector);
        pool.claimWithdrawal(9);
        vm.expectRevert(ISablePool.UnknownRequest.selector);
        pool.withdrawalRequest(9);
        vm.prank(alice);
        vm.expectRevert(ISablePool.ZeroAmount.selector);
        pool.requestWithdrawal(0);
    }

    function test_withdrawal_cancel() public {
        uint256 shares = _deposit(alice, 1e9);
        uint256 id = _request(alice, shares);
        vm.expectEmit(true, true, false, true, address(pool));
        emit WithdrawalCancelled(id, alice, shares);
        vm.prank(alice);
        pool.cancelWithdrawal(id);
        assertEq(pool.balanceOf(alice), shares);
        vm.prank(alice);
        vm.expectRevert(ISablePool.NothingClaimable.selector);
        pool.cancelWithdrawal(id);
    }

    function test_withdrawal_onlyUpToUnreservedAssets() public {
        uint256 shares = _deposit(alice, 1e9);
        perps.reserve(8e8); // 80% reserved
        uint256 id = _request(alice, shares);
        vm.warp(block.timestamp + 48 hours);
        uint256 got = _claim(alice, id);
        assertEq(got, 2e8, "only the free part");
        assertGt(pool.withdrawalRequest(id).shares, 0, "rest stays queued");
        assertEq(pool.freeAssets(), 0);
        vm.prank(alice);
        vm.expectRevert(ISablePool.NothingClaimable.selector);
        pool.claimWithdrawal(id);
        // Reserve released later: the rest becomes claimable.
        perps.release(8e8);
        uint256 got2 = _claim(alice, id);
        assertApproxEqAbs(got + got2, 1e9, 2);
        assertLe(got + got2, 1e9);
    }

    function test_withdrawal_cooldownChangeDoesNotAffectQueued() public {
        uint256 shares = _deposit(alice, 1e9);
        uint256 id = _request(alice, shares);
        vm.prank(gov);
        rc.setGlobalParam(ISableRiskConfig.GlobalParam.LpCooldownSec, 14 days);
        vm.warp(block.timestamp + 48 hours);
        assertEq(_claim(alice, id), 1e9);
    }

    // ------------------------------------------------------------------ reserve / release / profit

    function test_reserve_utilisationCap() public {
        _deposit(alice, 1e9);
        assertEq(pool.maxReservable(), 8e8);
        vm.expectEmit(false, false, false, true, address(pool));
        emit Reserved(8e8, 8e8);
        perps.reserve(8e8); // exactly at cap
        vm.expectRevert(abi.encodeWithSelector(ISablePool.UtilisationExceeded.selector, 8e8 + 1, 1e9));
        perps.reserve(1);
        vm.expectEmit(false, false, false, true, address(pool));
        emit Released(3e8, 5e8);
        perps.release(3e8);
        assertEq(pool.reserved(), 5e8);
        vm.expectRevert(ISablePool.ReleaseExceedsReserved.selector);
        perps.release(5e8 + 1);
    }

    function test_payProfit() public {
        _deposit(alice, 1e9);
        perps.reserve(5e8);
        uint256 before = sats.balanceOf(address(perps));
        vm.expectRevert(ISablePool.ProfitExceedsRelease.selector);
        perps.payProfit(1e8, 1e8 + 1);
        vm.expectRevert(ISablePool.ReleaseExceedsReserved.selector);
        perps.payProfit(5e8 + 1, 0);
        vm.expectEmit(false, false, false, true, address(pool));
        emit ProfitPaid(2e8, 1.5e8);
        perps.payProfit(2e8, 1.5e8);
        assertEq(sats.balanceOf(address(perps)) - before, 1.5e8);
        assertEq(pool.totalAssets(), 1e9 - 1.5e8);
        assertEq(pool.reserved(), 3e8);
    }

    function test_recordInflow_requiresTokens() public {
        vm.expectRevert(ISablePool.UnaccountedInflow.selector);
        perps.recordOnly(ISablePool.InflowKind.Borrow, 1, 0);
        vm.expectEmit(true, false, false, true, address(pool));
        emit Inflow(ISablePool.InflowKind.TradingFees, 600, 100);
        perps.sendInflow(ISablePool.InflowKind.TradingFees, 600, 100);
        assertEq(pool.totalAssets(), 600);
        assertEq(pool.insuranceAssets(), 100);
    }

    // ------------------------------------------------------------------ bad debt

    function test_badDebt_insuranceFirstThenLp() public {
        _deposit(alice, 1e9);
        perps.sendInflow(ISablePool.InflowKind.TradingFees, 0, 1e6);
        uint256 before = sats.balanceOf(address(perps));
        vm.expectEmit(false, false, false, true, address(pool));
        emit BadDebtCovered(5e5, 5e5, 0, 0);
        perps.coverBadDebt(5e5);
        assertEq(pool.insuranceAssets(), 5e5);
        assertEq(pool.totalAssets(), 1e9);
        vm.expectEmit(false, false, false, true, address(pool));
        emit BadDebtCovered(2e6, 5e5, 1.5e6, 0);
        (uint256 fi, uint256 fl) = perps.coverBadDebt(2e6);
        assertEq(fi, 5e5);
        assertEq(fl, 1.5e6);
        assertEq(pool.insuranceAssets(), 0);
        assertEq(pool.totalAssets(), 1e9 - 1.5e6);
        assertEq(sats.balanceOf(address(perps)) - before, 2.5e6);
        // More than everything: uncovered remainder is reported.
        vm.expectEmit(false, false, false, true, address(pool));
        emit BadDebtCovered(2e9, 0, 1e9 - 1.5e6, 2e9 - (1e9 - 1.5e6));
        perps.coverBadDebt(2e9);
        assertEq(pool.totalAssets(), 0);
    }

    // ------------------------------------------------------------------ NAV from aggregates

    function _linearLong(uint256 size, uint256 entry, uint256 price, uint256 coll, uint256 res)
        internal
        pure
        returns (IPerpsAggregates.MarketAggregate memory m)
    {
        m.inverse = false;
        m.price = price;
        m.longSide = IPerpsAggregates.SideAggregate(size, PerpsMath.linearEntryAcc(size, entry), coll, res);
    }

    function _set(IPerpsAggregates.MarketAggregate memory m) internal {
        IPerpsAggregates.MarketAggregate[] memory ms = new IPerpsAggregates.MarketAggregate[](1);
        ms[0] = m;
        perps.setMarkets(ms);
    }

    function test_nav_countsLossesAndCappedGains() public {
        _deposit(alice, 1e9);
        // 1,000 tokens long at 500,000 sats, now 450,000: trader loss 5e7 sats (collateral 1e8).
        _set(_linearLong(1000e18, 500_000e18, 450_000e18, 1e8, 9e8));
        assertEq(pool.unrealisedTraderPnl(), -5e7);
        assertEq(pool.nav(), 1e9 + 5e7);
        // Loss capped at the side's collateral.
        _set(_linearLong(1000e18, 500_000e18, 100_000e18, 1e8, 9e8));
        assertEq(pool.nav(), 1e9 + 1e8);
        // Gain capped at the side's reserve.
        _set(_linearLong(1000e18, 500_000e18, 2_000_000e18, 1e8, 9e8));
        assertEq(pool.nav(), 1e9 - 9e8);
        // No price: valued at the full reserve.
        _set(_linearLong(1000e18, 500_000e18, 0, 1e8, 3e8));
        assertEq(pool.nav(), 1e9 - 3e8);
    }

    function test_nav_inverseAndShortSides() public {
        _deposit(alice, 1e9);
        IPerpsAggregates.MarketAggregate memory m;
        m.inverse = true;
        m.price = 110_000e18;
        uint256 size = 10_000e18; // $10k
        m.longSide = IPerpsAggregates.SideAggregate(size, PerpsMath.inverseEntryAcc(true, size, 100_000e18), 1e7, 9e7);
        m.shortSide = IPerpsAggregates.SideAggregate(size, PerpsMath.inverseEntryAcc(false, size, 100_000e18), 1e7, 9e7);
        _set(m);
        int256 longPnl = PerpsMath.sidePnl(true, true, size, m.longSide.entryAcc, m.price);
        int256 shortPnl = PerpsMath.sidePnl(true, false, size, m.shortSide.entryAcc, m.price);
        assertGt(longPnl, 0);
        assertLt(shortPnl, 0);
        assertEq(pool.unrealisedTraderPnl(), longPnl + shortPnl);
        // Symmetric book: the pool's net exposure is only rounding (towards the traders).
        assertGe(longPnl + shortPnl, 0);
        assertLe(longPnl + shortPnl, 2);
        // A market with empty sides contributes nothing.
        m.longSide.totalSize = 0;
        m.shortSide.totalSize = 0;
        _set(m);
        assertEq(pool.nav(), 1e9);
    }

    function test_nav_floorsAtZero() public {
        _deposit(alice, 1e8);
        _set(_linearLong(1000e18, 500_000e18, 2_000_000e18, 1e8, 9e8));
        assertEq(pool.nav(), 0);
        // Deposits still work (virtual offset), at a near-zero share price.
        uint256 s = _deposit(bob, 1e8);
        assertGt(s, 1e8);
    }

    // ------------------------------------------------------------------ sandwich around a known loss

    /// An attacker who knows a trader is about to realise a large loss deposits right before it and tries to
    /// exit right after. The unrealised loss is already in NAV and the cooldown blocks a same-block exit.
    function test_sandwich_aroundKnownTraderLoss_isNeutralised() public {
        _deposit(alice, 1e9);
        // Trader long with collateral 2e8 deep under water (loss 1.5e8 at current price).
        _set(_linearLong(3000e18, 500_000e18, 450_000e18, 2e8, 1.8e9 / 10));
        uint256 navBefore = pool.nav();
        assertEq(navBefore, 1e9 + 1.5e8);

        // Attacker deposits before the realisation.
        uint256 eveShares = _deposit(eve, 1e9);
        uint256 eveValueAtEntry = pool.convertToAssets(eveShares);
        assertLe(eveValueAtEntry, 1e9);

        // Same-block exit attempt is blocked by the cooldown.
        uint256 id = _request(eve, eveShares);
        vm.prank(eve);
        vm.expectPartialRevert(ISablePool.StillLocked.selector);
        pool.claimWithdrawal(id);

        // The trader's loss is realised: aggregates drop the position, perps pays the loss to the pool.
        IPerpsAggregates.MarketAggregate[] memory none = new IPerpsAggregates.MarketAggregate[](0);
        perps.setMarkets(none);
        perps.sendInflow(ISablePool.InflowKind.TraderLoss, 1.5e8, 0);

        // NAV per share unchanged by the realisation: the attacker gains nothing.
        vm.warp(block.timestamp + 48 hours);
        uint256 got = _claim(eve, id);
        assertLe(got, 1e9, "no profit from the sandwich");
        assertApproxEqAbs(got, 1e9, 2);
    }

    /// An LP who sees a trader's large win coming cannot exit at the pre-loss NAV: the request is priced at
    /// claim time, after the cooldown.
    function test_frontRunExit_beforeTraderWin_bearsTheLoss() public {
        uint256 aShares = _deposit(alice, 1e9);
        _deposit(bob, 1e9);
        perps.reserve(5e8);
        uint256 id = _request(alice, aShares);
        // Trader wins 4e8 during the cooldown and is paid.
        perps.payProfit(5e8, 4e8);
        vm.warp(block.timestamp + 48 hours);
        uint256 got = _claim(alice, id);
        assertApproxEqAbs(got, 8e8, 2);
        assertLe(got, 8e8);
    }

    // ------------------------------------------------------------------ donations

    function test_absorbDonations_toInsurance_sharePriceUnchanged() public {
        _deposit(alice, 1e9);
        uint256 priceBefore = pool.convertToAssets(1e8);
        vm.prank(eve);
        sats.transfer(address(pool), 5e8);
        assertEq(pool.convertToAssets(1e8), priceBefore, "donation ignored by NAV");
        vm.expectEmit(false, false, false, true, address(pool));
        emit DonationAbsorbed(5e8);
        assertEq(pool.absorbDonations(), 5e8);
        assertEq(pool.insuranceAssets(), 5e8);
        assertEq(pool.convertToAssets(1e8), priceBefore);
        vm.expectRevert(ISablePool.ZeroAmount.selector);
        pool.absorbDonations();
    }

    // ------------------------------------------------------------------ P7: governor cannot drain

    function test_P7_governorCannotDrain() public {
        uint256 aShares = _deposit(alice, 1e9);
        perps.sendInflow(ISablePool.InflowKind.TradingFees, 0, 1e7);
        uint256 poolBal = sats.balanceOf(address(pool));
        uint256 assetsBefore = pool.totalAssets();
        uint256 insBefore = pool.insuranceAssets();

        vm.startPrank(gov);
        // Every bounded global knob to an extreme.
        for (uint256 i = 0; i <= uint256(ISableRiskConfig.GlobalParam.SequencerGraceSec); i++) {
            ISableRiskConfig.GlobalParam p = ISableRiskConfig.GlobalParam(i);
            (, uint256 hi) = rc.globalBounds(p);
            rc.setGlobalParam(p, hi);
        }
        // Every pool entry point.
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.reserve(1);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.release(0);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.payProfit(0, 0);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.recordInflow(ISablePool.InflowKind.TradingFees, 0, 0);
        vm.expectRevert(ISablePool.NotPerps.selector);
        pool.coverBadDebt(1);
        vm.expectRevert(ISablePool.NotDeployer.selector);
        pool.setPerps(gov);
        vm.expectRevert();
        pool.transferFrom(alice, gov, 1);
        vm.stopPrank();

        assertEq(sats.balanceOf(address(pool)), poolBal);
        assertEq(pool.totalAssets(), assetsBefore);
        assertEq(pool.insuranceAssets(), insBefore);
        assertEq(pool.balanceOf(alice), aShares);
        // Alice can still exit (cooldown at most the bounded 14 days).
        uint256 id = _request(alice, aShares);
        vm.warp(block.timestamp + 14 days);
        assertEq(_claim(alice, id), 1e9);
    }

    // ------------------------------------------------------------------ fuzz

    /// Rounding never lets a depositor withdraw more than they put in.
    function testFuzz_depositWithdrawNoProfit(uint64 seed, uint64 amt, uint64 fees) public {
        uint256 a0 = bound(seed, 1, 1e11);
        uint256 a1 = bound(amt, 1, 1e11);
        _deposit(alice, a0);
        perps.sendInflow(ISablePool.InflowKind.TradingFees, bound(fees, 0, 1e11), 0);
        uint256 shares;
        vm.prank(bob);
        try pool.deposit(a1, bob) returns (uint256 s) {
            shares = s;
        } catch {
            return; // zero shares for a dust deposit: rejected, nothing lost
        }
        uint256 id = _request(bob, shares);
        vm.warp(block.timestamp + 48 hours);
        uint256 got = _claim(bob, id);
        assertLe(got, a1);
    }
}
