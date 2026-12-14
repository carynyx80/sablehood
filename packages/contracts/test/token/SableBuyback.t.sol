// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {SableBuyback} from "../../src/token/SableBuyback.sol";
import {SableToken} from "../../src/token/SableToken.sol";
import {ISwapRoute} from "../../src/token/interfaces/ISwapRoute.sol";
import {ITwapSource} from "../../src/token/interfaces/ITwapSource.sol";
import {TestSats} from "./utils/TestSats.sol";
import {TestRoute, TestTwap} from "./utils/TestSwap.sol";

contract SableBuybackTest is Test {
    TestSats sats;
    SableToken sable;
    SableBuyback bb;
    TestRoute route;
    TestTwap twap;
    address governor = makeAddr("governor");
    address keeper = makeAddr("keeper");
    uint256 constant SUPPLY = 1e9 * 1e18; // test value only
    uint256 constant RATE = 1e12; // test value only: sable wei per sat
    uint256 constant MAX = 100_000; // test value only

    event RouteSet(address route);
    event TwapSourceSet(address twap);
    event SlippageSet(uint16 bps);
    event MaxAmountPerCallSet(uint256 amount);
    event BuybackExecuted(address indexed caller, uint256 satsIn, uint256 twapOut, uint256 minOut, uint256 sableBurned);
    event BuybackSkipped(address indexed caller, uint8 reason);

    function setUp() public {
        vm.warp(1_700_000_000);
        sats = new TestSats();
        sable = new SableToken("Test Sable", "tSABLE", SUPPLY, address(this));
        bb = new SableBuyback(sats, sable, governor, 200, MAX);
        route = new TestRoute(RATE);
        twap = new TestTwap(RATE);
        sable.transfer(address(route), SUPPLY / 2);
    }

    function _configure() internal {
        vm.startPrank(governor);
        bb.setRoute(route);
        bb.setTwapSource(twap);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ constructor / setters
    function test_constructor() public {
        assertEq(address(bb.sats()), address(sats));
        assertEq(address(bb.sable()), address(sable));
        assertEq(bb.governor(), governor);
        assertEq(bb.slippageBps(), 200);
        assertEq(bb.maxAmountPerCall(), MAX);
        assertEq(address(bb.route()), address(0));
        assertEq(address(bb.twap()), address(0));
        assertEq(bb.nextBuybackAt(), 0);

        vm.expectRevert(SableBuyback.ZeroAddress.selector);
        new SableBuyback(IERC20(address(0)), sable, governor, 200, MAX);
        vm.expectRevert(SableBuyback.ZeroAddress.selector);
        new SableBuyback(sats, ERC20Burnable(address(0)), governor, 200, MAX);
        vm.expectRevert(SableBuyback.ZeroAddress.selector);
        new SableBuyback(sats, sable, address(0), 200, MAX);
        vm.expectRevert(SableBuyback.SameToken.selector);
        new SableBuyback(IERC20(address(sable)), sable, governor, 200, MAX);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.SlippageOutOfBounds.selector, 9));
        new SableBuyback(sats, sable, governor, 9, MAX);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.SlippageOutOfBounds.selector, 1_001));
        new SableBuyback(sats, sable, governor, 1_001, MAX);
        vm.expectRevert(SableBuyback.ZeroAmount.selector);
        new SableBuyback(sats, sable, governor, 200, 0);
        new SableBuyback(sats, sable, governor, 10, 1);
        new SableBuyback(sats, sable, governor, 1_000, 1);
    }

    function test_setters_onlyGovernor() public {
        vm.expectRevert(SableBuyback.NotGovernor.selector);
        bb.setRoute(route);
        vm.expectRevert(SableBuyback.NotGovernor.selector);
        bb.setTwapSource(twap);
        vm.expectRevert(SableBuyback.NotGovernor.selector);
        bb.setSlippageBps(100);
        vm.expectRevert(SableBuyback.NotGovernor.selector);
        bb.setMaxAmountPerCall(1);

        vm.startPrank(governor);
        vm.expectEmit(true, true, true, true);
        emit RouteSet(address(route));
        bb.setRoute(route);
        vm.expectEmit(true, true, true, true);
        emit TwapSourceSet(address(twap));
        bb.setTwapSource(twap);
        vm.expectEmit(true, true, true, true);
        emit SlippageSet(100);
        bb.setSlippageBps(100);
        vm.expectEmit(true, true, true, true);
        emit MaxAmountPerCallSet(5);
        bb.setMaxAmountPerCall(5);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.SlippageOutOfBounds.selector, 0));
        bb.setSlippageBps(0);
        vm.expectRevert(SableBuyback.ZeroAmount.selector);
        bb.setMaxAmountPerCall(0);
        bb.setRoute(ISwapRoute(address(0)));
        bb.setTwapSource(ITwapSource(address(0)));
        vm.stopPrank();
        assertEq(address(bb.route()), address(0));
    }

    // ------------------------------------------------------------------ skips
    function test_skip_noRoute() public {
        sats.mint(address(bb), 10);
        vm.expectEmit(true, true, true, true);
        emit BuybackSkipped(keeper, 1);
        vm.prank(keeper);
        assertEq(bb.buyback(), 0);
        assertEq(sats.balanceOf(address(bb)), 10);
        assertEq(bb.lastBuybackAt(), 0);
    }

    function test_skip_noTwap() public {
        vm.prank(governor);
        bb.setRoute(route);
        sats.mint(address(bb), 10);
        vm.expectEmit(true, true, true, true);
        emit BuybackSkipped(keeper, 2);
        vm.prank(keeper);
        bb.buyback();
        assertEq(sats.balanceOf(address(bb)), 10);
    }

    function test_skip_noBalance() public {
        _configure();
        vm.expectEmit(true, true, true, true);
        emit BuybackSkipped(address(this), 3);
        bb.buyback();
        assertEq(bb.lastBuybackAt(), 0);
    }

    // ------------------------------------------------------------------ buyback
    function test_buyback_burns() public {
        _configure();
        sats.mint(address(bb), 1_000);
        uint256 supplyBefore = sable.totalSupply();
        uint256 out = 1_000 * RATE;
        uint256 minOut = out * 9_800 / 10_000;
        vm.expectEmit(true, true, true, true);
        emit BuybackExecuted(keeper, 1_000, out, minOut, out);
        vm.prank(keeper);
        assertEq(bb.buyback(), out);
        assertEq(sable.totalSupply(), supplyBefore - out);
        assertEq(sable.balanceOf(address(bb)), 0);
        assertEq(sats.balanceOf(address(bb)), 0);
        assertEq(sats.allowance(address(bb), address(route)), 0);
        assertEq(bb.totalSatsSpent(), 1_000);
        assertEq(bb.totalSableBurned(), out);
        assertEq(bb.lastBuybackAt(), block.timestamp);
    }

    function test_buyback_maxPerCall() public {
        _configure();
        sats.mint(address(bb), MAX * 3 + 7);
        bb.buyback();
        assertEq(sats.balanceOf(address(bb)), MAX * 2 + 7);
        assertEq(bb.totalSatsSpent(), MAX);
    }

    function test_buyback_rateLimit() public {
        _configure();
        sats.mint(address(bb), MAX * 3);
        bb.buyback();
        uint64 next = uint64(block.timestamp) + 1 hours;
        assertEq(bb.nextBuybackAt(), next);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.TooSoon.selector, next));
        bb.buyback();
        vm.warp(next - 1);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.TooSoon.selector, next));
        bb.buyback();
        vm.warp(next);
        bb.buyback();
        assertEq(bb.totalSatsSpent(), MAX * 2);
    }

    function test_buyback_slippageProtection() public {
        _configure();
        sats.mint(address(bb), 1_000);
        // TWAP says the price is 2% + 1 wei better than what the route gives -> route reverts its own check
        twap.setRate(RATE * 10_000 / 9_800 + 1);
        vm.expectRevert(bytes("slippage"));
        bb.buyback();
        // A route that ignores minOut is caught by the buyback's own balance check.
        route.setMode(1, 1);
        twap.setRate(RATE);
        uint256 minOut = 1_000 * RATE * 9_800 / 10_000;
        route.setMode(1, 1_000 * RATE - minOut + 1);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.InsufficientOutput.selector, minOut - 1, minOut));
        bb.buyback();
        // exactly minOut passes
        route.setMode(1, 1_000 * RATE - minOut);
        assertEq(bb.buyback(), minOut);
    }

    function test_buyback_routeMustPullExactly() public {
        _configure();
        sats.mint(address(bb), 1_000);
        route.setMode(2, 0);
        vm.expectRevert(abi.encodeWithSelector(SableBuyback.RouteDidNotPullExactly.selector, 999, 1_000));
        bb.buyback();
    }

    function test_buyback_zeroQuote() public {
        _configure();
        twap.setRate(0);
        sats.mint(address(bb), 1_000);
        vm.expectRevert(SableBuyback.ZeroQuote.selector);
        bb.buyback();
        assertEq(bb.lastBuybackAt(), 0);
    }

    function testFuzz_buyback(uint256 bal, uint256 maxPer, uint16 slip) public {
        bal = bound(bal, 1, 1e14);
        maxPer = bound(maxPer, 1, 1e14);
        slip = uint16(bound(slip, 10, 1_000));
        _configure();
        vm.startPrank(governor);
        bb.setMaxAmountPerCall(maxPer);
        bb.setSlippageBps(slip);
        vm.stopPrank();
        sats.mint(address(bb), bal);
        uint256 supplyBefore = sable.totalSupply();
        uint256 burned = bb.buyback();
        uint256 spent = bal < maxPer ? bal : maxPer;
        assertEq(burned, spent * RATE);
        assertEq(sable.totalSupply(), supplyBefore - burned);
        assertEq(sats.balanceOf(address(bb)), bal - spent);
    }
}
