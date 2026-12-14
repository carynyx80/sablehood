// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SableStaking} from "../../src/token/SableStaking.sol";
import {SableToken} from "../../src/token/SableToken.sol";
import {TestSats} from "./utils/TestSats.sol";

contract SableStakingTest is Test {
    TestSats sats;
    SableToken sable;
    SableStaking st;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address[3] users;
    uint256 constant SUPPLY = 1e9 * 1e18; // test value only
    uint256 constant P = 1e36;

    event Staked(address indexed account, uint256 amount);
    event UnstakeRequested(address indexed account, uint256 amount, uint256 pendingTotal, uint64 unlockAt);
    event Withdrawn(address indexed account, uint256 amount);
    event RewardAdded(uint256 amount, uint256 rewardPerToken);
    event RewardClaimed(address indexed account, address indexed to, uint256 amount);

    function setUp() public {
        vm.warp(1_700_000_000);
        sats = new TestSats();
        sable = new SableToken("Test Sable", "tSABLE", SUPPLY, address(this));
        st = new SableStaking(sable, sats);
        users = [alice, bob, carol];
        for (uint256 i = 0; i < 3; ++i) {
            sable.transfer(users[i], SUPPLY / 3);
            vm.prank(users[i]);
            sable.approve(address(st), type(uint256).max);
        }
    }

    function _stake(address u, uint256 a) internal {
        vm.prank(u);
        st.stake(a);
    }

    function _reward(uint256 a) internal {
        sats.mint(address(st), a);
        st.notifyReward();
    }

    // ------------------------------------------------------------------ constructor
    function test_constructor() public {
        assertEq(address(st.stakeToken()), address(sable));
        assertEq(address(st.rewardToken()), address(sats));
        assertEq(st.UNSTAKE_COOLDOWN(), 7 days);
        vm.expectRevert(SableStaking.ZeroAddress.selector);
        new SableStaking(IERC20(address(0)), sats);
        vm.expectRevert(SableStaking.ZeroAddress.selector);
        new SableStaking(sable, IERC20(address(0)));
        vm.expectRevert(SableStaking.SameToken.selector);
        new SableStaking(sable, sable);
    }

    // ------------------------------------------------------------------ stake / unstake
    function test_stake() public {
        vm.expectEmit(true, true, true, true);
        emit Staked(alice, 10e18);
        _stake(alice, 10e18);
        assertEq(st.stakedOf(alice), 10e18);
        assertEq(st.totalStaked(), 10e18);
        assertEq(sable.balanceOf(address(st)), 10e18);
        vm.expectRevert(SableStaking.ZeroAmount.selector);
        _stake(alice, 0);
    }

    function test_unstakeCooldownBoundary() public {
        _stake(alice, 10e18);
        uint64 unlock = uint64(block.timestamp) + 7 days;
        vm.expectEmit(true, true, true, true);
        emit UnstakeRequested(alice, 4e18, 4e18, unlock);
        vm.prank(alice);
        st.requestUnstake(4e18);
        assertEq(st.stakedOf(alice), 6e18);
        assertEq(st.totalStaked(), 6e18);
        assertEq(st.totalPendingUnstake(), 4e18);
        (uint256 amt, uint64 at) = st.pendingUnstake(alice);
        assertEq(amt, 4e18);
        assertEq(at, unlock);

        vm.warp(unlock - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SableStaking.CooldownActive.selector, unlock));
        st.withdraw();
        vm.warp(unlock);
        uint256 before = sable.balanceOf(alice);
        vm.expectEmit(true, true, true, true);
        emit Withdrawn(alice, 4e18);
        vm.prank(alice);
        st.withdraw();
        assertEq(sable.balanceOf(alice), before + 4e18);
        assertEq(st.totalPendingUnstake(), 0);
        vm.prank(alice);
        vm.expectRevert(SableStaking.NothingPending.selector);
        st.withdraw();
    }

    function test_unstake_secondRequestRestartsClock() public {
        _stake(alice, 10e18);
        vm.prank(alice);
        st.requestUnstake(1e18);
        vm.warp(block.timestamp + 6 days);
        vm.prank(alice);
        st.requestUnstake(2e18);
        (uint256 amt, uint64 at) = st.pendingUnstake(alice);
        assertEq(amt, 3e18);
        assertEq(at, block.timestamp + 7 days);
    }

    function test_unstake_reverts() public {
        _stake(alice, 1e18);
        vm.startPrank(alice);
        vm.expectRevert(SableStaking.ZeroAmount.selector);
        st.requestUnstake(0);
        vm.expectRevert(abi.encodeWithSelector(SableStaking.InsufficientStake.selector, 2e18, 1e18));
        st.requestUnstake(2e18);
        vm.stopPrank();
    }

    function test_pendingUnstakeDoesNotEarn() public {
        _stake(alice, 10e18);
        _stake(bob, 10e18);
        vm.prank(alice);
        st.requestUnstake(10e18);
        _reward(1_000);
        assertEq(st.earned(alice), 0);
        assertEq(st.earned(bob), 1_000);
    }

    // ------------------------------------------------------------------ rewards
    function test_rewards_proRata() public {
        _stake(alice, 1e18);
        _stake(bob, 3e18);
        sats.mint(address(st), 1_000);
        vm.expectEmit(true, true, true, true);
        emit RewardAdded(1_000, 1_000 * P / 4e18);
        st.notifyReward();
        assertEq(st.earned(alice), 250);
        assertEq(st.earned(bob), 750);
        vm.expectEmit(true, true, true, true);
        emit RewardClaimed(alice, carol, 250);
        vm.prank(alice);
        st.claim(carol);
        assertEq(sats.balanceOf(carol), 250);
        assertEq(st.rewardReserve(), 750);
        assertEq(st.earned(alice), 0);
        vm.prank(alice);
        vm.expectRevert(SableStaking.NothingToClaim.selector);
        st.claim(alice);
        vm.prank(alice);
        vm.expectRevert(SableStaking.ZeroAddress.selector);
        st.claim(address(0));
    }

    function test_rewards_waitWhileNothingStaked() public {
        sats.mint(address(st), 500);
        assertEq(st.notifyReward(), 0);
        assertEq(st.unnotifiedRewards(), 500);
        _stake(alice, 1e18); // notify inside stake runs before alice's stake -> still waiting
        assertEq(st.earned(alice), 0);
        assertEq(st.notifyReward(), 500);
        assertEq(st.earned(alice), 500);
        assertEq(st.unnotifiedRewards(), 0);
    }

    function test_rewards_unnotifiedCreditedToExistingStakersBeforeNewStake() public {
        _stake(alice, 1e18);
        sats.mint(address(st), 1_000); // arrives without notification
        _stake(bob, 1e18); // stake() notifies first: alice gets it all
        assertEq(st.earned(alice), 1_000);
        assertEq(st.earned(bob), 0);
    }

    function test_claimNotifiesFirst() public {
        _stake(alice, 1e18);
        sats.mint(address(st), 77);
        vm.prank(alice);
        assertEq(st.claim(alice), 77);
    }

    function test_notify_noFreshRewards() public {
        _stake(alice, 1e18);
        assertEq(st.notifyReward(), 0);
    }

    // ------------------------------------------------------------------ fuzz
    function testFuzz_rewardMath(uint256 a, uint256 b, uint256 c, uint256 r) public {
        uint256 cap = SUPPLY / 3;
        a = bound(a, 1, cap);
        b = bound(b, 1, cap);
        c = bound(c, 1, cap);
        r = bound(r, 1, 2_100_000_000_000_000);
        _stake(alice, a);
        _stake(bob, b);
        _stake(carol, c);
        _reward(r);
        uint256 t = a + b + c;
        uint256 delta = r * P / t;
        uint256 sum;
        uint256[3] memory s = [a, b, c];
        for (uint256 i = 0; i < 3; ++i) {
            uint256 e = st.earned(users[i]);
            assertEq(e, s[i] * delta / P);
            // never more than the exact pro-rata share, and at most 1 sat below it (+ precision loss)
            assertLe(e * t, s[i] * r);
            assertGe(e + 2, s[i] * r / t);
            sum += e;
        }
        assertLe(sum, r);
        for (uint256 i = 0; i < 3; ++i) {
            if (st.earned(users[i]) > 0) {
                vm.prank(users[i]);
                st.claim(users[i]);
            }
        }
        assertEq(sats.balanceOf(address(st)), r - sum);
    }

    /// Random action sequence: owed rewards never exceed the reserve, and the reserve never exceeds the balance.
    function testFuzz_sequenceSolvent(uint256 seed) public {
        for (uint256 step = 0; step < 24; ++step) {
            seed = uint256(keccak256(abi.encode(seed, step)));
            address u = users[seed % 3];
            uint256 op = (seed >> 8) % 5;
            uint256 amt = (seed >> 16) % 1e24 + 1;
            if (op == 0) {
                _stake(u, amt);
            } else if (op == 1) {
                uint256 s = st.stakedOf(u);
                if (s > 0) {
                    vm.prank(u);
                    st.requestUnstake(amt % s + 1);
                }
            } else if (op == 2) {
                sats.mint(address(st), amt % 1e12 + 1);
                st.notifyReward();
            } else if (op == 3) {
                if (st.earned(u) > 0) {
                    vm.prank(u);
                    st.claim(u);
                }
            } else {
                vm.warp(block.timestamp + 8 days);
                (uint256 p,) = st.pendingUnstake(u);
                if (p > 0) {
                    vm.prank(u);
                    st.withdraw();
                }
            }
            uint256 owed = st.earned(alice) + st.earned(bob) + st.earned(carol);
            assertLe(owed, st.rewardReserve());
            assertLe(st.rewardReserve(), sats.balanceOf(address(st)));
            assertEq(sable.balanceOf(address(st)), st.totalStaked() + st.totalPendingUnstake());
        }
    }
}
