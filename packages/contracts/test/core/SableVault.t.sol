// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {IWotsVerifier} from "../../src/interfaces/IWotsVerifier.sol";
import {TestToken, FeeOnTransferToken, ReentrantReceiver, ForceSend, NoReturnToken} from "./utils/TestTokens.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

/// Unit tests for every SableVault path that needs no WOTS+ signature (no ffi). Signature paths:
/// SableVaultSigned.t.sol.
contract SableVaultTest is VaultTestBase {
    bytes32 constant R1 = keccak256("root-1");
    bytes32 constant R2 = keccak256("root-2");

    // ------------------------------------------------------------------ constructor / constants

    function test_constructor_state() public view {
        assertEq(address(vault.verifier()), address(verifier));
        assertEq(vault.owner(), owner);
        assertEq(vault.NATIVE(), address(0));
        assertEq(vault.EXIT_DELAY(), 14 days);
        assertEq(vault.EXIT_WINDOW(), 7 days);
        assertEq(vault.LEAVES(), 1024);
        assertEq(vault.MAX_TOKENS_PER_ACCOUNT(), 32);
        assertEq(vault.WITHDRAW_TAG(), keccak256("sablehold/v1/withdraw"));
        assertEq(vault.ROTATE_TAG(), keccak256("sablehold/v1/rotate"));
        assertEq(vault.CANCEL_TAG(), keccak256("sablehold/v1/cancel"));
    }

    function test_constructor_revert_zeroVerifier() public {
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SableVault(IWotsVerifier(address(0)), owner);
    }

    function test_constructor_revert_zeroOwner() public {
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        new SableVault(verifier, address(0));
    }

    // ------------------------------------------------------------------ setRoot

    function test_setRoot() public {
        vm.expectEmit(address(vault));
        emit RootSet(alice, R1);
        _setRoot(alice, R1);
        assertEq(vault.rootOf(alice), R1);
        assertEq(vault.rootOwner(R1), alice);
        assertFalse(vault.rootRetired(R1));
    }

    function test_setRoot_revert_zeroRoot() public {
        vm.expectRevert(PqGuard.ZeroRoot.selector);
        _setRoot(alice, bytes32(0));
    }

    function test_setRoot_revert_alreadySet() public {
        _setRoot(alice, R1);
        vm.expectRevert(PqGuard.RootAlreadySet.selector);
        _setRoot(alice, R2);
        // even the same root again
        vm.expectRevert(PqGuard.RootAlreadySet.selector);
        _setRoot(alice, R1);
    }

    function test_setRoot_revert_ownedByOther() public {
        _setRoot(alice, R1);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, R1));
        _setRoot(bob, R1);
    }

    function test_setRoot_revert_closed_and_checkOrder() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        _setRoot(alice, R2);
        // r != 0 is checked before closed
        vm.expectRevert(PqGuard.ZeroRoot.selector);
        _setRoot(alice, bytes32(0));
    }

    function test_setRoot_revert_retiredRootByExit() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        assertTrue(vault.rootRetired(R1));
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, R1));
        _setRoot(bob, R1);
    }

    function test_setRoot_checkOrder_alreadySetBeforeUnavailable() public {
        _setRoot(alice, R1);
        _setRoot(bob, R2);
        vm.expectRevert(PqGuard.RootAlreadySet.selector);
        _setRoot(alice, R2);
    }

    // ------------------------------------------------------------------ deposit (ERC-20)

    function test_deposit() public {
        _setRoot(alice, R1);
        tok.mint(alice, 100);
        vm.startPrank(alice);
        tok.approve(address(vault), 100);
        vm.expectEmit(address(vault));
        emit Deposited(alice, address(tok), 60);
        vault.deposit(address(tok), 60);
        vault.deposit(address(tok), 40);
        vm.stopPrank();
        assertEq(vault.balanceOf(alice, address(tok)), 100);
        assertEq(vault.totalHeld(address(tok)), 100);
        assertEq(tok.balanceOf(address(vault)), 100);
        address[] memory ts = vault.tokensOf(alice);
        assertEq(ts.length, 1);
        assertEq(ts[0], address(tok));
    }

    function test_deposit_revert_zeroToken() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        vault.deposit(address(0), 1);
    }

    function test_deposit_revert_zeroAmount() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.deposit(address(tok), 0);
    }

    function test_deposit_revert_noRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.deposit(address(tok), 1);
    }

    /// A closed account has no root, so deposit stops at the rootOf check (`NoRoot`) before `!closed`.
    function test_deposit_revert_closedAccount() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.deposit(address(tok), 1);
    }

    function test_deposit_checkOrder() public {
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        vault.deposit(address(0), 0);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.deposit(address(tok), 0);
        vm.stopPrank();
    }

    function test_deposit_revert_noAllowance() public {
        _setRoot(alice, R1);
        tok.mint(alice, 10);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(vault), 0, 10)
        );
        vault.deposit(address(tok), 10);
    }

    function test_deposit_feeOnTransfer_creditsWhatArrived() public {
        FeeOnTransferToken fot = new FeeOnTransferToken(100); // 1%
        _setRoot(alice, R1);
        fot.mint(alice, 10_000);
        vm.startPrank(alice);
        fot.approve(address(vault), 10_000);
        vm.expectEmit(address(vault));
        emit Deposited(alice, address(fot), 9_900);
        vault.deposit(address(fot), 10_000);
        vm.stopPrank();
        assertEq(vault.balanceOf(alice, address(fot)), 9_900);
        assertEq(vault.totalHeld(address(fot)), 9_900);
        assertEq(fot.balanceOf(address(vault)), 9_900);
    }

    function test_deposit_revert_nothingReceived() public {
        FeeOnTransferToken fot = new FeeOnTransferToken(10_000); // everything burned
        _setRoot(alice, R1);
        fot.mint(alice, 100);
        vm.startPrank(alice);
        fot.approve(address(vault), 100);
        vm.expectRevert(SableVault.NothingReceived.selector);
        vault.deposit(address(fot), 100);
        vm.stopPrank();
    }

    function test_deposit_noReturnToken() public {
        NoReturnToken nrt = new NoReturnToken();
        _setRoot(alice, R1);
        nrt.mint(alice, 500);
        vm.startPrank(alice);
        nrt.approve(address(vault), 500);
        vault.deposit(address(nrt), 500);
        vm.stopPrank();
        assertEq(vault.balanceOf(alice, address(nrt)), 500);
    }

    function test_deposit_tokenLimit() public {
        _setRoot(alice, R1);
        for (uint256 i; i < 32; ++i) {
            _deposit(alice, new TestToken("T"), 1);
        }
        assertEq(vault.tokensOf(alice).length, 32);
        // an already-held token can still be topped up
        address first = vault.tokensOf(alice)[0];
        TestToken(first).mint(alice, 1);
        vm.startPrank(alice);
        TestToken(first).approve(address(vault), 1);
        vault.deposit(first, 1);
        TestToken t33 = new TestToken("T33");
        t33.mint(alice, 1);
        t33.approve(address(vault), 1);
        vm.expectRevert(SableVault.TooManyTokens.selector);
        vault.deposit(address(t33), 1);
        // native counts toward the limit too
        vm.expectRevert(SableVault.TooManyTokens.selector);
        vault.depositNative{value: 1}();
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ deposit (native)

    function test_depositNative() public {
        _setRoot(alice, R1);
        vm.expectEmit(address(vault));
        emit Deposited(alice, address(0), 1 ether);
        vm.prank(alice);
        vault.depositNative{value: 1 ether}();
        assertEq(vault.balanceOf(alice, address(0)), 1 ether);
        assertEq(vault.totalHeld(address(0)), 1 ether);
        assertEq(address(vault).balance, 1 ether);
        assertEq(vault.tokensOf(alice)[0], address(0));
    }

    function test_receive_deposits() public {
        _setRoot(alice, R1);
        vm.expectEmit(address(vault));
        emit Deposited(alice, address(0), 2 ether);
        vm.prank(alice);
        (bool ok,) = address(vault).call{value: 2 ether}("");
        assertTrue(ok);
        assertEq(vault.balanceOf(alice, address(0)), 2 ether);
    }

    function test_depositNative_revert_zero() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.depositNative{value: 0}();
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        (bool ok,) = address(vault).call("");
        ok;
    }

    function test_depositNative_revert_noRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.depositNative{value: 1}();
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        (bool ok,) = address(vault).call{value: 1}("");
        ok;
    }

    function test_depositNative_revert_closed() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.depositNative{value: 1}();
    }

    // ------------------------------------------------------------------ withdraw: checks before the signature

    function test_withdraw_revert_zeroTo() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        vault.withdraw(address(tok), address(0), 1, 0, "");
    }

    function test_withdraw_revert_zeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.withdraw(address(tok), bob, 0, 0, "");
    }

    function test_withdraw_revert_noRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.withdraw(address(tok), bob, 1, 0, "");
    }

    function test_withdraw_revert_insufficient() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 5);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SableVault.InsufficientBalance.selector, 5, 6));
        vault.withdraw(address(tok), bob, 6, 0, "");
    }

    function test_withdraw_revert_leafOutOfRange() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 5);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, 1024));
        vault.withdraw(address(tok), bob, 5, 1024, "");
    }

    function test_withdraw_revert_badSignature_bitNotKept() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 5);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok), bob, 5, 7, new bytes(2500));
        assertFalse(vault.isUsed(R1, 7));
        assertEq(vault.usedCount(R1), 0);
    }

    // ------------------------------------------------------------------ requestExit

    function test_requestExit() public {
        _setRoot(alice, R1);
        vm.expectEmit(address(vault));
        emit ExitRequested(alice, 1, carol, uint64(T0 + 14 days), uint64(T0 + 21 days));
        vm.prank(alice);
        vault.requestExit(carol);
        (address to, uint64 nonce, uint64 unlockAt, uint64 expiresAt) = vault.pendingExit(alice);
        assertEq(to, carol);
        assertEq(nonce, 1);
        assertEq(unlockAt, T0 + 14 days);
        assertEq(expiresAt, T0 + 21 days);
        assertEq(vault.exitNonce(alice), 1);
        assertEq(_state(alice), 1);
    }

    function test_requestExit_replaces() public {
        _setRoot(alice, R1);
        _requestExit(alice, carol);
        vm.warp(T0 + 3 days);
        vm.expectEmit(address(vault));
        emit ExitRequested(alice, 2, bob, uint64(T0 + 17 days), uint64(T0 + 24 days));
        vm.prank(alice);
        vault.requestExit(bob);
        (address to, uint64 nonce,,) = vault.pendingExit(alice);
        assertEq(to, bob);
        assertEq(nonce, 2);
    }

    function test_requestExit_revert_zeroTo() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(PqGuard.ZeroAddress.selector);
        vault.requestExit(address(0));
    }

    function test_requestExit_revert_noRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.requestExit(carol);
    }

    function test_requestExit_revert_closed() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.requestExit(carol);
    }

    // ------------------------------------------------------------------ cancelExit: checks before the signature

    function test_cancelExit_revert_noRoot() public {
        vm.prank(relayer);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.cancelExit(alice, 1, 0, "");
    }

    function test_cancelExit_revert_leafOutOfRange() public {
        _setRoot(alice, R1);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, type(uint32).max));
        vault.cancelExit(alice, 1, type(uint32).max, "");
    }

    function test_cancelExit_revert_badSignature() public {
        _setRoot(alice, R1);
        _requestExit(alice, carol);
        vm.prank(relayer);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.cancelExit(alice, 1, 3, new bytes(10));
        assertFalse(vault.isUsed(R1, 3));
        assertEq(_state(alice), 1);
    }

    // ------------------------------------------------------------------ rotateRoot: checks before the signatures

    function test_rotateRoot_revert_noRoot() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.rotateRoot(R2, 0, "", 0, "");
    }

    function test_rotateRoot_revert_zeroNewRoot() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(PqGuard.ZeroRoot.selector);
        vault.rotateRoot(bytes32(0), 0, "", 0, "");
    }

    function test_rotateRoot_revert_newRootUnavailable() public {
        _setRoot(alice, R1);
        _setRoot(bob, R2);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, R2));
        vault.rotateRoot(R2, 0, "", 0, "");
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, R1));
        vault.rotateRoot(R1, 0, "", 0, "");
        vm.stopPrank();
    }

    function test_rotateRoot_revert_oldLeafOutOfRange() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, 1024));
        vault.rotateRoot(R2, 1024, "", 0, "");
    }

    function test_rotateRoot_revert_badOldSignature() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.rotateRoot(R2, 0, new bytes(2500), 0, "");
        assertFalse(vault.isUsed(R1, 0));
    }

    // ------------------------------------------------------------------ executeExit

    function test_executeExit_revert_noPending() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
    }

    function test_executeExit_revert_locked() public {
        _setRoot(alice, R1);
        (, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitLocked.selector, unlockAt));
        vault.executeExit();
    }

    function test_executeExit_revert_expired() public {
        _setRoot(alice, R1);
        (,, uint64 expiresAt) = _requestExit(alice, carol);
        vm.warp(expiresAt);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitExpired.selector, expiresAt));
        vault.executeExit();
    }

    function test_executeExit_paysEverything_andCloses() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 70);
        _deposit(alice, tok2, 30);
        _depositNative(alice, 3 ether);
        (uint64 nonce, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);

        vm.expectEmit(address(vault));
        emit RootRetired(alice, R1);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(tok), carol, 70, true);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(tok2), carol, 30, true);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(0), carol, 3 ether, true);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        vault.executeExit();

        assertTrue(vault.closed(alice));
        assertTrue(vault.rootRetired(R1));
        assertEq(vault.rootOf(alice), bytes32(0));
        assertEq(vault.rootOwner(R1), alice);
        assertEq(tok.balanceOf(carol), 70);
        assertEq(tok2.balanceOf(carol), 30);
        assertEq(carol.balance, 3 ether);
        assertEq(vault.tokensOf(alice).length, 0);
        assertEq(vault.totalHeld(address(tok)), 0);
        assertEq(vault.totalHeld(address(0)), 0);
        assertEq(_state(alice), 0);
        (address to,,,) = vault.pendingExit(alice);
        assertEq(to, address(0));
    }

    function test_executeExit_nativeRecipientReverts_keepsBalance_thenClaim() public {
        ReentrantReceiver rcv = new ReentrantReceiver();
        rcv.configure(address(0), "", true);
        _setRoot(alice, R1);
        _depositNative(alice, 1 ether);
        _deposit(alice, tok, 9);
        (uint64 nonce, uint64 unlockAt,) = _requestExit(alice, address(rcv));
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(0), address(rcv), 1 ether, false);
        vm.expectEmit(address(vault));
        emit ExitTransfer(alice, address(tok), address(rcv), 9, true);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, address(rcv));
        vm.prank(alice);
        vault.executeExit();
        assertEq(vault.balanceOf(alice, address(0)), 1 ether);
        assertEq(vault.totalHeld(address(0)), 1 ether);
        assertEq(vault.tokensOf(alice).length, 1);

        // claimClosed to the same failing receiver reverts and can be retried elsewhere
        vm.prank(alice);
        vm.expectRevert(SableVault.NativeTransferFailed.selector);
        vault.claimClosed(address(0), address(rcv));
        vm.expectEmit(address(vault));
        emit ClosedClaim(alice, address(0), bob, 1 ether);
        uint256 before = bob.balance;
        vm.prank(alice);
        vault.claimClosed(address(0), bob);
        assertEq(bob.balance - before, 1 ether);
        assertEq(vault.balanceOf(alice, address(0)), 0);
        assertEq(vault.totalHeld(address(0)), 0);
        assertEq(vault.tokensOf(alice).length, 0);
    }

    function test_executeExit_emptyAccount() public {
        _setRoot(alice, R1);
        (uint64 nonce, uint64 unlockAt,) = _requestExit(alice, carol);
        vm.warp(unlockAt);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        vault.executeExit();
        assertTrue(vault.closed(alice));
    }

    function test_closedAccount_everythingElseRefused() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        vault.setRoot(R2);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.deposit(address(tok), 1);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.depositNative{value: 1}();
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.withdraw(address(tok), bob, 1, 0, "");
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.requestExit(carol);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.rotateRoot(R2, 0, "", 0, "");
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
        vm.stopPrank();
        vm.prank(relayer);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.cancelExit(alice, 1, 0, "");
    }

    // ------------------------------------------------------------------ claimClosed

    function test_claimClosed_revert_notClosed() public {
        _setRoot(alice, R1);
        vm.prank(alice);
        vm.expectRevert(SableVault.AccountNotClosed.selector);
        vault.claimClosed(address(tok), alice);
    }

    function test_claimClosed_revert_zeroBalance() public {
        _setRoot(alice, R1);
        _closeAccount(alice, carol);
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.claimClosed(address(tok), alice);
    }

    // ------------------------------------------------------------------ sweepSurplus

    function test_sweepSurplus_revert_notOwner() public {
        vm.prank(alice);
        vm.expectRevert(SableVault.NotOwner.selector);
        vault.sweepSurplus(address(tok), alice);
    }

    function test_sweepSurplus_revert_noSurplus() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 10);
        vm.startPrank(owner);
        vm.expectRevert(SableVault.NoSurplus.selector);
        vault.sweepSurplus(address(tok), owner);
        vm.expectRevert(SableVault.NoSurplus.selector);
        vault.sweepSurplus(address(0), owner);
        vm.stopPrank();
    }

    function test_sweepSurplus_erc20_onlyExcess() public {
        _setRoot(alice, R1);
        _deposit(alice, tok, 10);
        tok.mint(address(vault), 4); // sent directly, owed to nobody
        vm.expectEmit(address(vault));
        emit SurplusSwept(address(tok), owner, 4);
        vm.prank(owner);
        vault.sweepSurplus(address(tok), owner);
        assertEq(tok.balanceOf(owner), 4);
        assertEq(tok.balanceOf(address(vault)), 10);
        assertEq(vault.balanceOf(alice, address(tok)), 10);
        vm.prank(owner);
        vm.expectRevert(SableVault.NoSurplus.selector);
        vault.sweepSurplus(address(tok), owner);
    }

    function test_sweepSurplus_forcedEth() public {
        _setRoot(alice, R1);
        _depositNative(alice, 1 ether);
        new ForceSend{value: 0.5 ether}(payable(address(vault)));
        assertEq(address(vault).balance, 1.5 ether);
        assertEq(vault.totalHeld(address(0)), 1 ether);
        vm.expectEmit(address(vault));
        emit SurplusSwept(address(0), owner, 0.5 ether);
        vm.prank(owner);
        vault.sweepSurplus(address(0), owner);
        assertEq(owner.balance, 0.5 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function test_sweepSurplus_revert_nativeTransferFailed() public {
        ReentrantReceiver rcv = new ReentrantReceiver();
        rcv.configure(address(0), "", true);
        new ForceSend{value: 1}(payable(address(vault)));
        vm.prank(owner);
        vm.expectRevert(SableVault.NativeTransferFailed.selector);
        vault.sweepSurplus(address(0), address(rcv));
    }

    // ------------------------------------------------------------------ views

    function test_views_bitmapBounds() public view {
        assertEq(vault.usedBitmap(R1, 0), 0);
        assertEq(vault.usedBitmap(R1, 4), 0);
        assertEq(vault.usedBitmap(R1, type(uint256).max), 0);
        assertFalse(vault.isUsed(R1, 1024));
        assertFalse(vault.isUsed(R1, type(uint32).max));
        assertEq(vault.usedCount(R1), 0);
    }

    function test_views_exitStates() public {
        _setRoot(alice, R1);
        (uint8 s, PqGuard.Exit memory e) = vault.exitState(alice);
        assertEq(s, 0);
        assertEq(e.unlockAt, 0);
        (uint64 nonce, uint64 unlockAt, uint64 expiresAt) = _requestExit(alice, carol);
        (s, e) = vault.exitState(alice);
        assertEq(s, 1);
        assertEq(e.to, carol);
        assertEq(e.nonce, nonce);
        assertEq(e.unlockAt, unlockAt);
        assertEq(e.expiresAt, expiresAt);
        vm.warp(unlockAt);
        assertEq(_state(alice), 2);
        vm.warp(expiresAt);
        assertEq(_state(alice), 3);
    }

    function test_views_digests_matchFormula() public {
        _setRoot(alice, R1);
        assertEq(
            vault.withdrawDigest(alice, address(tok), bob, 5, 9),
            keccak256(
                abi.encode(
                    keccak256("sablehold/v1/withdraw"),
                    block.chainid,
                    address(vault),
                    alice,
                    R1,
                    address(tok),
                    bob,
                    uint256(5),
                    uint256(9)
                )
            )
        );
        assertEq(
            vault.rotateDigest(alice, R1, R2),
            keccak256(abi.encode(keccak256("sablehold/v1/rotate"), block.chainid, address(vault), alice, R1, R2))
        );
        assertEq(
            vault.cancelDigest(alice, 3),
            keccak256(
                abi.encode(keccak256("sablehold/v1/cancel"), block.chainid, address(vault), alice, R1, uint256(3))
            )
        );
        // digests over "no root" use bytes32(0)
        assertEq(
            vault.cancelDigest(bob, 1),
            keccak256(
                abi.encode(keccak256("sablehold/v1/cancel"), block.chainid, address(vault), bob, bytes32(0), uint256(1))
            )
        );
    }

    function test_tokenSet_swapAndPop_viaExit() public {
        _setRoot(alice, R1);
        TestToken[5] memory ts;
        for (uint256 i; i < 5; ++i) {
            ts[i] = new TestToken("T");
            _deposit(alice, ts[i], i + 1);
        }
        assertEq(vault.tokensOf(alice).length, 5);
        _closeAccount(alice, carol);
        assertEq(vault.tokensOf(alice).length, 0);
        for (uint256 i; i < 5; ++i) {
            assertEq(ts[i].balanceOf(carol), i + 1);
        }
    }

    function test_verifierIsImmutableAndNotRouter() public view {
        assertEq(address(vault.verifier()), address(verifier));
        assertEq(WotsVerifier(address(vault.verifier())).SIG_BYTES(), 2500);
    }
}
