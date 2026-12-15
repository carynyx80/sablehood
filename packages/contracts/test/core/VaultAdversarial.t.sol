// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {
    TestToken,
    FeeOnTransferToken,
    NoReturnToken,
    BrokenToken,
    WeirdReturnToken,
    ReentrantToken,
    ReentrantReceiver,
    ForceSend
} from "./utils/TestTokens.sol";

/// Adversarial tokens and recipients (Q8) on paths that need no signature.
contract VaultAdversarialTest is VaultTestBase {
    bytes32 constant R1 = keccak256("adv-root-1");

    function setUp() public override {
        super.setUp();
        _setRoot(alice, R1);
    }

    function _reentryError() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    function test_reentrantToken_onDeposit_blocked() public {
        ReentrantToken rt = new ReentrantToken();
        rt.mint(alice, 100);
        vm.prank(alice);
        rt.approve(address(vault), 100);
        rt.setHook(address(vault), abi.encodeCall(SableVault.deposit, (address(rt), 1)));
        vm.prank(alice);
        vault.deposit(address(rt), 50);
        assertFalse(rt.lastHookOk());
        assertEq(rt.lastHookRet(), _reentryError());
        assertEq(vault.balanceOf(alice, address(rt)), 50);
        assertEq(vault.totalHeld(address(rt)), 50);
    }

    function test_reentrantToken_onExit_blocked() public {
        ReentrantToken rt = new ReentrantToken();
        rt.mint(alice, 100);
        vm.prank(alice);
        rt.approve(address(vault), 100);
        vm.prank(alice);
        vault.deposit(address(rt), 100);
        _deposit(alice, tok, 7);
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        // during the exit transfer the token tries to sweep / claim / execute again
        rt.setHook(address(vault), abi.encodeCall(SableVault.claimClosed, (address(tok), address(rt))));
        vm.prank(alice);
        vault.executeExit();
        assertFalse(rt.lastHookOk());
        assertEq(rt.lastHookRet(), _reentryError());
        assertEq(rt.balanceOf(carol), 100);
        assertEq(tok.balanceOf(carol), 7);
        assertEq(vault.totalHeld(address(rt)), 0);
    }

    function test_reentrantEthRecipient_onExit_blocked() public {
        ReentrantReceiver rcv = new ReentrantReceiver();
        _depositNative(alice, 1 ether);
        (, uint64 unlockAt,) = _requestExit(alice, address(rcv));
        vm.warp(unlockAt);
        rcv.configure(address(vault), abi.encodeCall(SableVault.claimClosed, (address(0), address(rcv))), false);
        vm.prank(alice);
        vault.executeExit();
        assertFalse(rcv.lastOk());
        assertEq(rcv.lastRet(), _reentryError());
        assertEq(address(rcv).balance, 1 ether);
        assertEq(vault.balanceOf(alice, address(0)), 0);
        assertEq(address(vault).balance, 0);
    }

    function test_noReturnToken_exit_ok() public {
        NoReturnToken nrt = new NoReturnToken();
        nrt.mint(alice, 10);
        vm.startPrank(alice);
        nrt.approve(address(vault), 10);
        vault.deposit(address(nrt), 10);
        vm.stopPrank();
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(nrt), carol, 10, true);
        vm.prank(alice);
        vault.executeExit();
        assertEq(nrt.balanceOf(carol), 10);
    }

    function test_feeOnTransfer_exit() public {
        FeeOnTransferToken fot = new FeeOnTransferToken(250); // 2.5%
        fot.mint(alice, 10_000);
        vm.startPrank(alice);
        fot.approve(address(vault), 10_000);
        vault.deposit(address(fot), 10_000);
        vm.stopPrank();
        assertEq(vault.balanceOf(alice, address(fot)), 9_750);
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(fot), carol, 9_750, true);
        vm.prank(alice);
        vault.executeExit();
        assertEq(fot.balanceOf(address(vault)), 0);
        assertEq(vault.totalHeld(address(fot)), 0);
        assertEq(fot.balanceOf(carol), 9_507); // 9_750 minus the token's own 2.5% fee
    }

    function _brokenSetup(uint8 mode) internal returns (BrokenToken brk) {
        brk = new BrokenToken();
        brk.mint(alice, 40);
        vm.startPrank(alice);
        brk.approve(address(vault), 40);
        vault.deposit(address(brk), 40);
        vm.stopPrank();
        _deposit(alice, tok, 5);
        _depositNative(alice, 1 ether);
        brk.setMode(mode);
    }

    function _exitWithFailure(address bad, uint256 amount) internal {
        (uint64 nonce, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit RootRetired(alice, R1);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, bad, carol, amount, false);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(tok), carol, 5, true);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(0), carol, 1 ether, true);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        vault.executeExit();
        assertTrue(vault.closed(alice));
        assertEq(vault.balanceOf(alice, bad), amount);
        assertEq(vault.totalHeld(bad), amount);
        address[] memory left = vault.tokensOf(alice);
        assertEq(left.length, 1);
        assertEq(left[0], bad);
        assertEq(tok.balanceOf(carol), 5);
        assertEq(carol.balance, 1 ether);
    }

    function test_revertingToken_exitStillCloses_thenClaim() public {
        BrokenToken brk = _brokenSetup(1);
        _exitWithFailure(address(brk), 40);
        // claim reverts while the token is broken and can be retried later
        vm.prank(alice);
        vm.expectRevert("BrokenToken: transfer disabled");
        vault.claimClosed(address(brk), alice);
        brk.setMode(0);
        vm.expectEmit(address(vault));
        emit ClosedClaim(alice, address(brk), bob, 40);
        vm.prank(alice);
        vault.claimClosed(address(brk), bob);
        assertEq(brk.balanceOf(bob), 40);
        assertEq(vault.tokensOf(alice).length, 0);
        assertEq(vault.totalHeld(address(brk)), 0);
    }

    function test_falseReturningToken_exit_okFalse() public {
        BrokenToken brk = _brokenSetup(2);
        _exitWithFailure(address(brk), 40);
    }

    function test_weirdReturnToken_exit_okFalse() public {
        WeirdReturnToken w = new WeirdReturnToken();
        w.mint(alice, 3);
        vm.startPrank(alice);
        w.approve(address(vault), 3);
        vault.deposit(address(w), 3);
        vm.stopPrank();
        _deposit(alice, tok, 5);
        _depositNative(alice, 1 ether);
        // The token moved its balance but answered with a non-`true` word: treated as failed, balance kept
        // (owed by accounting); the tokens physically left, so this is the token's own inconsistency.
        _exitWithFailure(address(w), 3);
    }

    /// A token that burns all forwarded gas: with a normal block gas budget the 1/64 left is enough for the rest.
    function test_gasBurningToken_exit_okFalse() public {
        BrokenToken brk = _brokenSetup(3);
        (uint64 nonce, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(brk), carol, 40, false);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        vault.executeExit{gas: 30_000_000}();
        assertTrue(vault.closed(alice));
    }

    function test_tokenLimit_32_fullExit() public {
        TestToken[] memory ts = new TestToken[](31);
        for (uint256 i; i < 31; ++i) {
            ts[i] = new TestToken("T");
            _deposit(alice, ts[i], 1000 + i);
        }
        _depositNative(alice, 1 ether);
        assertEq(vault.tokensOf(alice).length, 32);
        TestToken extra = new TestToken("X");
        extra.mint(alice, 1);
        vm.startPrank(alice);
        extra.approve(address(vault), 1);
        vm.expectRevert(SableVault.TooManyTokens.selector);
        vault.deposit(address(extra), 1);
        vm.stopPrank();
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.prank(alice);
        uint256 g = gasleft();
        vault.executeExit();
        g -= gasleft();
        emit log_named_uint("executeExit gas, 32 tokens", g);
        assertLt(g, 3_000_000);
        for (uint256 i; i < 31; ++i) {
            assertEq(ts[i].balanceOf(carol), 1000 + i);
        }
        assertEq(carol.balance, 1 ether);
        assertEq(vault.tokensOf(alice).length, 0);
    }

    function test_forcedEth_isSurplusNotBalance() public {
        _depositNative(alice, 2 ether);
        new ForceSend{value: 3 ether}(payable(address(vault)));
        assertEq(vault.balanceOf(alice, address(0)), 2 ether);
        assertEq(vault.totalHeld(address(0)), 2 ether);
        vm.prank(owner);
        vault.sweepSurplus(address(0), owner);
        assertEq(owner.balance, 3 ether);
        assertEq(address(vault).balance, 2 ether);
        // the account's ETH still exits in full
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.prank(alice);
        vault.executeExit();
        assertEq(carol.balance, 2 ether);
    }

    /// The owner's only power: no sweep can touch owed balances, whatever the order.
    function test_ownerCannotTouchBalances() public {
        _deposit(alice, tok, 100);
        _depositNative(alice, 1 ether);
        vm.startPrank(owner);
        vm.expectRevert(SableVault.NoSurplus.selector);
        vault.sweepSurplus(address(tok), owner);
        vm.expectRevert(SableVault.NoSurplus.selector);
        vault.sweepSurplus(address(0), owner);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.withdraw(address(tok), owner, 1, 0, "");
        vm.stopPrank();
        assertEq(vault.balanceOf(alice, address(tok)), 100);
    }

    /// Self-only deposits: there is no way to credit another account.
    function test_depositsAreSelfOnly() public {
        tok.mint(bob, 10);
        vm.startPrank(bob);
        tok.approve(address(vault), 10);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.deposit(address(tok), 10);
        vm.stopPrank();
        assertEq(vault.tokensOf(alice).length, 0);
    }
}

/// Adversarial cases on the signed withdraw path (ffi).
contract VaultAdversarialSignedTest is VaultTestBase {
    bytes32 rootA;

    function setUp() public override {
        super.setUp();
        _requireFfi();
        rootA = _aliceRoot();
    }

    function test_reentrantToken_onWithdraw_blocked() public {
        ReentrantToken rt = new ReentrantToken();
        rt.mint(alice, 100);
        vm.startPrank(alice);
        rt.approve(address(vault), 100);
        vault.deposit(address(rt), 100);
        vm.stopPrank();
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(rt), bob, 60, 30);
        // while sending, the token re-enters withdraw with the same (already consumed) signature
        rt.setHook(address(vault), abi.encodeCall(SableVault.withdraw, (address(rt), bob, 60, 30, sig)));
        vm.prank(alice);
        vault.withdraw(address(rt), bob, 60, 30, sig);
        assertFalse(rt.lastHookOk());
        assertEq(rt.lastHookRet(), abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector));
        assertEq(rt.balanceOf(bob), 60);
        assertEq(vault.balanceOf(alice, address(rt)), 40);
        assertEq(vault.totalHeld(address(rt)), 40);
    }

    function test_reentrantEthRecipient_onWithdraw_blocked() public {
        ReentrantReceiver rcv = new ReentrantReceiver();
        _depositNative(alice, 2 ether);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(0), address(rcv), 1 ether, 31);
        rcv.configure(
            address(vault), abi.encodeCall(SableVault.withdraw, (address(0), address(rcv), 1 ether, 31, sig)), false
        );
        vm.prank(alice);
        vault.withdraw(address(0), address(rcv), 1 ether, 31, sig);
        assertFalse(rcv.lastOk());
        assertEq(address(rcv).balance, 1 ether);
        assertEq(vault.balanceOf(alice, address(0)), 1 ether);
    }

    function test_feeOnTransfer_withdraw() public {
        FeeOnTransferToken fot = new FeeOnTransferToken(100);
        fot.mint(alice, 10_000);
        vm.startPrank(alice);
        fot.approve(address(vault), 10_000);
        vault.deposit(address(fot), 10_000);
        vm.stopPrank();
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(fot), bob, 9_900, 32);
        vm.prank(alice);
        vault.withdraw(address(fot), bob, 9_900, 32, sig);
        assertEq(fot.balanceOf(bob), 9_801);
        assertEq(fot.balanceOf(address(vault)), 0);
        assertEq(vault.totalHeld(address(fot)), 0);
    }
}
