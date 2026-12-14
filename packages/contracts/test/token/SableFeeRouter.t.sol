// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SableFeeRouter} from "../../src/token/SableFeeRouter.sol";
import {SableStaking} from "../../src/token/SableStaking.sol";
import {SableToken} from "../../src/token/SableToken.sol";
import {TestSats} from "./utils/TestSats.sol";

contract SableFeeRouterTest is Test {
    TestSats sats;
    SableToken sable;
    SableStaking staking;
    SableFeeRouter router;
    address buyback = makeAddr("buyback");
    address governor = makeAddr("governor");
    address alice = makeAddr("alice");

    event StakingBpsSet(uint16 bps);
    event Distributed(uint256 total, uint256 toStaking, uint256 toBuyback);

    function setUp() public {
        sats = new TestSats();
        sable = new SableToken("Test Sable", "tSABLE", 1_000e18, alice);
        staking = new SableStaking(sable, sats);
        router = new SableFeeRouter(sats, address(staking), buyback, governor, 5_000);
        vm.startPrank(alice);
        sable.approve(address(staking), type(uint256).max);
        staking.stake(100e18);
        vm.stopPrank();
    }

    function test_constructor() public {
        assertEq(address(router.sats()), address(sats));
        assertEq(router.staking(), address(staking));
        assertEq(router.buyback(), buyback);
        assertEq(router.governor(), governor);
        assertEq(router.stakingBps(), 5_000);
        vm.expectEmit(true, true, true, true);
        emit StakingBpsSet(10_000);
        new SableFeeRouter(sats, address(staking), buyback, governor, 10_000);
    }

    function test_constructor_reverts() public {
        vm.expectRevert(SableFeeRouter.ZeroAddress.selector);
        new SableFeeRouter(IERC20(address(0)), address(staking), buyback, governor, 1);
        vm.expectRevert(SableFeeRouter.ZeroAddress.selector);
        new SableFeeRouter(sats, address(0), buyback, governor, 1);
        vm.expectRevert(SableFeeRouter.ZeroAddress.selector);
        new SableFeeRouter(sats, address(staking), address(0), governor, 1);
        vm.expectRevert(SableFeeRouter.ZeroAddress.selector);
        new SableFeeRouter(sats, address(staking), buyback, address(0), 1);
        vm.expectRevert(abi.encodeWithSelector(SableFeeRouter.BpsOutOfBounds.selector, 10_001));
        new SableFeeRouter(sats, address(staking), buyback, governor, 10_001);
    }

    function test_setStakingBps() public {
        vm.expectRevert(SableFeeRouter.NotGovernor.selector);
        router.setStakingBps(1);
        vm.startPrank(governor);
        vm.expectEmit(true, true, true, true);
        emit StakingBpsSet(0);
        router.setStakingBps(0);
        assertEq(router.stakingBps(), 0);
        router.setStakingBps(10_000);
        vm.expectRevert(abi.encodeWithSelector(SableFeeRouter.BpsOutOfBounds.selector, 10_001));
        router.setStakingBps(10_001);
        vm.stopPrank();
    }

    function test_distribute_split() public {
        sats.mint(address(router), 1_001);
        vm.expectEmit(true, true, true, true);
        emit Distributed(1_001, 500, 501);
        (uint256 s, uint256 b) = router.distribute();
        assertEq(s, 500);
        assertEq(b, 501);
        assertEq(sats.balanceOf(address(staking)), 500);
        assertEq(sats.balanceOf(buyback), 501);
        assertEq(sats.balanceOf(address(router)), 0);
        // staking accounted the reward immediately
        assertEq(staking.rewardReserve(), 500);
        assertEq(staking.earned(alice), 500);
    }

    function test_distribute_extremes() public {
        vm.prank(governor);
        router.setStakingBps(0);
        sats.mint(address(router), 100);
        router.distribute();
        assertEq(sats.balanceOf(buyback), 100);
        assertEq(sats.balanceOf(address(staking)), 0);

        vm.prank(governor);
        router.setStakingBps(10_000);
        sats.mint(address(router), 100);
        router.distribute();
        assertEq(sats.balanceOf(buyback), 100);
        assertEq(sats.balanceOf(address(staking)), 100);
    }

    function test_distribute_nothing() public {
        vm.expectRevert(SableFeeRouter.NothingToDistribute.selector);
        router.distribute();
    }

    function testFuzz_distribute(uint256 amount, uint16 bps) public {
        amount = bound(amount, 1, 2_100_000_000_000_000);
        bps = uint16(bound(bps, 0, 10_000));
        vm.prank(governor);
        router.setStakingBps(bps);
        sats.mint(address(router), amount);
        (uint256 s, uint256 b) = router.distribute();
        assertEq(s + b, amount);
        assertEq(s, amount * bps / 10_000);
        assertEq(sats.balanceOf(address(staking)), s);
        assertEq(sats.balanceOf(buyback), b);
    }
}
