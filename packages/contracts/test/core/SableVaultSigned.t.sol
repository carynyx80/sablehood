// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {NoReturnToken, BrokenToken, ReentrantReceiver} from "./utils/TestTokens.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// Unit tests for the signature paths (withdraw, rotateRoot, cancelExit) with real WOTS+ signatures from the TS
/// signer via vm.ffi. Run with `FOUNDRY_PROFILE=ffi`; skipped otherwise.
contract SableVaultSignedTest is VaultTestBase {
    bytes32 rootA;

    function setUp() public override {
        super.setUp();
        _requireFfi();
        rootA = _aliceRoot();
    }

    // ------------------------------------------------------------------ withdraw

    function test_withdraw_erc20() public {
        _deposit(alice, tok, 100);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 60, 0);
        vm.expectEmit(address(vault));
        emit KeyUsed(rootA, 0, 1);
        vm.expectEmit(address(vault));
        emit Withdrawn(alice, address(tok), bob, 60, 0);
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 60, 0, sig);
        assertEq(tok.balanceOf(bob), 60);
        assertEq(vault.balanceOf(alice, address(tok)), 40);
        assertEq(vault.totalHeld(address(tok)), 40);
        assertTrue(vault.isUsed(rootA, 0));
        assertEq(vault.usedCount(rootA), 1);
        assertEq(vault.usedBitmap(rootA, 0), 1);
        assertEq(vault.tokensOf(alice).length, 1);

        // full balance removes the token from the set; leaf 1023 is the last valid leaf (word 3, bit 255)
        sig = _withdrawSig(MASTER_A, 0, alice, address(tok), alice, 40, 1023);
        vm.prank(alice);
        vault.withdraw(address(tok), alice, 40, 1023, sig);
        assertEq(vault.tokensOf(alice).length, 0);
        assertEq(vault.usedBitmap(rootA, 3), 1 << 255);
        assertEq(vault.usedCount(rootA), 2);
    }

    function test_withdraw_native() public {
        _depositNative(alice, 2 ether);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(0), carol, 2 ether, 300);
        vm.expectEmit(address(vault));
        emit Withdrawn(alice, address(0), carol, 2 ether, 300);
        vm.prank(alice);
        vault.withdraw(address(0), carol, 2 ether, 300, sig);
        assertEq(carol.balance, 2 ether);
        assertEq(vault.totalHeld(address(0)), 0);
        assertTrue(vault.isUsed(rootA, 300));
        assertEq(vault.usedBitmap(rootA, 1), 1 << 44);
    }

    function test_withdraw_revert_nativeTransferFailed() public {
        ReentrantReceiver rcv = new ReentrantReceiver();
        rcv.configure(address(0), "", true);
        _depositNative(alice, 1 ether);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(0), address(rcv), 1 ether, 4);
        vm.prank(alice);
        vm.expectRevert(SableVault.NativeTransferFailed.selector);
        vault.withdraw(address(0), address(rcv), 1 ether, 4, sig);
        assertFalse(vault.isUsed(rootA, 4)); // whole call reverted
    }

    function test_withdraw_revert_replay() public {
        _deposit(alice, tok, 100);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 10, 5);
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 10, 5, sig);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, rootA, uint32(5)));
        vault.withdraw(address(tok), bob, 10, 5, sig);
    }

    /// The signature binds every field: changing amount, recipient, token or leaf invalidates it.
    function test_withdraw_revert_badSignature_bindings() public {
        _deposit(alice, tok, 100);
        _deposit(alice, tok2, 100);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 10, 6);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok), bob, 11, 6, sig);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok), carol, 10, 6, sig);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok2), bob, 10, 6, sig);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok), bob, 10, 7, sig);
        vm.stopPrank();
        // a different wallet with the same signature: digest binds the account
        _setRoot(bob, keccak256("bob-root"));
        _deposit(bob, tok, 100);
        vm.prank(bob);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.withdraw(address(tok), bob, 10, 6, sig);
        // the genuine call still works (nothing was consumed)
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 10, 6, sig);
    }

    function test_withdraw_noReturnToken() public {
        NoReturnToken nrt = new NoReturnToken();
        nrt.mint(alice, 50);
        vm.startPrank(alice);
        nrt.approve(address(vault), 50);
        vault.deposit(address(nrt), 50);
        vm.stopPrank();
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(nrt), bob, 50, 8);
        vm.prank(alice);
        vault.withdraw(address(nrt), bob, 50, 8, sig);
        assertEq(nrt.balanceOf(bob), 50);
    }

    function test_withdraw_revert_tokenReturnsFalse() public {
        BrokenToken brk = new BrokenToken();
        brk.mint(alice, 50);
        vm.startPrank(alice);
        brk.approve(address(vault), 50);
        vault.deposit(address(brk), 50);
        vm.stopPrank();
        brk.setMode(2);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(brk), bob, 50, 9);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(brk)));
        vault.withdraw(address(brk), bob, 50, 9, sig);
    }

    function test_withdraw_whileExitPending() public {
        _deposit(alice, tok, 100);
        _requestExit(alice, carol);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 100, 10);
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 100, 10, sig);
        assertEq(_state(alice), 1);
        assertEq(tok.balanceOf(bob), 100);
    }

    // ------------------------------------------------------------------ rotateRoot

    function _rotateSigs(bytes32 newRoot, uint32 oldLeaf, uint32 newLeaf)
        internal
        returns (bytes memory oldSig, bytes memory newSig)
    {
        bytes32 d = vault.rotateDigest(alice, rootA, newRoot);
        oldSig = _sign(MASTER_A, 0, oldLeaf, d);
        newSig = _sign(MASTER_A, 1, newLeaf, d);
    }

    function test_rotateRoot() public {
        bytes32 rootA1 = _root(MASTER_A, 1);
        (bytes memory oldSig, bytes memory newSig) = _rotateSigs(rootA1, 11, 0);
        vm.expectEmit(address(vault));
        emit KeyUsed(rootA, 11, 2);
        vm.expectEmit(address(vault));
        emit KeyUsed(rootA1, 0, 3);
        vm.expectEmit(address(vault));
        emit RootRotated(alice, rootA, rootA1);
        vm.expectEmit(address(vault));
        emit RootRetired(alice, rootA);
        vm.prank(alice);
        vault.rotateRoot(rootA1, 11, oldSig, 0, newSig);
        assertEq(vault.rootOf(alice), rootA1);
        assertEq(vault.rootOwner(rootA1), alice);
        assertTrue(vault.rootRetired(rootA));
        assertFalse(vault.rootRetired(rootA1));
        assertTrue(vault.isUsed(rootA, 11));
        assertTrue(vault.isUsed(rootA1, 0));

        // the retired root can never come back, for anyone
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, rootA));
        _setRoot(bob, rootA);
        // balances survive rotation and the new tree signs withdrawals
        _deposit(alice, tok, 5);
        bytes memory sig = _withdrawSig(MASTER_A, 1, alice, address(tok), bob, 5, 1);
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 5, 1, sig);
        assertEq(tok.balanceOf(bob), 5);
    }

    function test_rotateRoot_cancelsPendingExit() public {
        bytes32 rootA1 = _root(MASTER_A, 1);
        (uint64 nonce,,) = _requestExit(alice, carol);
        (bytes memory oldSig, bytes memory newSig) = _rotateSigs(rootA1, 12, 2);
        vm.expectEmit(address(vault));
        emit ExitCancelled(alice, nonce, 12, true);
        vm.expectEmit(address(vault));
        emit RootRotated(alice, rootA, rootA1);
        vm.prank(alice);
        vault.rotateRoot(rootA1, 12, oldSig, 2, newSig);
        assertEq(_state(alice), 0);
        (address to,,,) = vault.pendingExit(alice);
        assertEq(to, address(0));
    }

    function test_rotateRoot_revert_newLeafOutOfRange() public {
        bytes32 rootA1 = _root(MASTER_A, 1);
        (bytes memory oldSig,) = _rotateSigs(rootA1, 13, 3);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, 1024));
        vault.rotateRoot(rootA1, 13, oldSig, 1024, "");
    }

    function test_rotateRoot_revert_badNewSignature_nothingKept() public {
        bytes32 rootA1 = _root(MASTER_A, 1);
        (bytes memory oldSig,) = _rotateSigs(rootA1, 14, 4);
        // new tree signature over the wrong digest
        bytes memory wrong = _sign(MASTER_A, 1, 4, keccak256("not the rotate digest"));
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.rotateRoot(rootA1, 14, oldSig, 4, wrong);
        assertFalse(vault.isUsed(rootA, 14));
        assertFalse(vault.isUsed(rootA1, 4));
        assertEq(vault.rootOf(alice), rootA);
    }

    function test_rotateRoot_revert_oldKeyAlreadyUsed() public {
        _deposit(alice, tok, 1);
        bytes memory w = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 1, 15);
        vm.prank(alice);
        vault.withdraw(address(tok), bob, 1, 15, w);
        bytes32 rootA1 = _root(MASTER_A, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, rootA, uint32(15)));
        vault.rotateRoot(rootA1, 15, w, 5, "");
    }

    /// A signature from a tree that is not the claimed new root is refused.
    function test_rotateRoot_revert_newSigFromOtherTree() public {
        bytes32 rootA1 = _root(MASTER_A, 1);
        bytes32 d = vault.rotateDigest(alice, rootA, rootA1);
        bytes memory oldSig = _sign(MASTER_A, 0, 16, d);
        bytes memory foreign = _sign(MASTER_B, 0, 6, d);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.rotateRoot(rootA1, 16, oldSig, 6, foreign);
    }

    // ------------------------------------------------------------------ cancelExit

    function test_cancelExit_byAnyone() public {
        (uint64 nonce,,) = _requestExit(alice, carol);
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, nonce, 20);
        vm.expectEmit(address(vault));
        emit KeyUsed(rootA, 20, 4);
        vm.expectEmit(address(vault));
        emit ExitCancelled(alice, nonce, 20, true);
        vm.prank(relayer);
        vault.cancelExit(alice, nonce, 20, sig);
        assertEq(_state(alice), 0);
        assertTrue(vault.isUsed(rootA, 20));
    }

    function test_cancelExit_staleNonce_burnsLeaf() public {
        _requestExit(alice, carol);
        (uint64 nonce2,,) = _requestExit(alice, bob);
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, 1, 21);
        vm.expectEmit(address(vault));
        emit ExitCancelled(alice, 1, 21, false);
        vm.prank(relayer);
        vault.cancelExit(alice, 1, 21, sig);
        assertTrue(vault.isUsed(rootA, 21));
        (, PqGuard.Exit memory e) = vault.exitState(alice);
        assertEq(e.nonce, nonce2);
        assertEq(_state(alice), 1);
    }

    function test_cancelExit_nothingPending() public {
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, 7, 22);
        vm.expectEmit(address(vault));
        emit ExitCancelled(alice, 7, 22, false);
        vault.cancelExit(alice, 7, 22, sig);
        assertTrue(vault.isUsed(rootA, 22));
    }

    function test_cancelExit_revert_replay() public {
        (uint64 nonce,,) = _requestExit(alice, carol);
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, nonce, 23);
        vault.cancelExit(alice, nonce, 23, sig);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, rootA, uint32(23)));
        vault.cancelExit(alice, nonce, 23, sig);
    }

    function test_cancelExit_revert_wrongNonceForSig() public {
        (uint64 nonce,,) = _requestExit(alice, carol);
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, nonce, 24);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.cancelExit(alice, nonce + 1, 24, sig);
        // a withdraw signature can't be used as a cancel signature (different tag)
        bytes memory w = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 1, 25);
        vm.expectRevert(PqGuard.BadSignature.selector);
        vault.cancelExit(alice, nonce, 25, w);
    }
}
