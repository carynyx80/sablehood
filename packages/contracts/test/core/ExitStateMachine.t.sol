// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";

/// Q7.3 exit state machine: every arrow and every non-arrow, with real WOTS+ signatures for cancel / rotate and
/// vm.warp at exactly unlockAt - 1, unlockAt, expiresAt - 1, expiresAt. States: 0 NONE, 1 LOCKED, 2 OPEN,
/// 3 EXPIRED; CLOSED = `closed(account)`.
contract ExitStateMachineTest is VaultTestBase {
    uint8 constant NONE = 0;
    uint8 constant LOCKED = 1;
    uint8 constant OPEN = 2;
    uint8 constant EXPIRED = 3;

    bytes32 rootA;
    uint32 nextLeaf = 100;

    function setUp() public override {
        super.setUp();
        _requireFfi();
        rootA = _aliceRoot();
        _deposit(alice, tok, 1000);
    }

    function _leaf() internal returns (uint32 l) {
        l = nextLeaf++;
    }

    function _cancel(uint64 nonce) internal returns (uint32 leaf) {
        leaf = _leaf();
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, nonce, leaf);
        vm.prank(relayer);
        vault.cancelExit(alice, nonce, leaf, sig);
    }

    function _rotate() internal returns (uint32 oldLeaf) {
        bytes32 rootA1 = _root(MASTER_A, 1);
        bytes32 d = vault.rotateDigest(alice, rootA, rootA1);
        oldLeaf = _leaf();
        bytes memory oldSig = _sign(MASTER_A, 0, oldLeaf, d);
        bytes memory newSig = _sign(MASTER_A, 1, 0, d);
        vm.prank(alice);
        vault.rotateRoot(rootA1, oldLeaf, oldSig, 0, newSig);
    }

    function _toLocked() internal returns (uint64 nonce, uint64 unlockAt, uint64 expiresAt) {
        (nonce, unlockAt, expiresAt) = _requestExit(alice, carol);
        assertEq(_state(alice), LOCKED);
    }

    function _toOpen() internal returns (uint64 nonce, uint64 unlockAt, uint64 expiresAt) {
        (nonce, unlockAt, expiresAt) = _toLocked();
        vm.warp(unlockAt);
        assertEq(_state(alice), OPEN);
    }

    function _toExpired() internal returns (uint64 nonce, uint64 unlockAt, uint64 expiresAt) {
        (nonce, unlockAt, expiresAt) = _toLocked();
        vm.warp(expiresAt);
        assertEq(_state(alice), EXPIRED);
    }

    // ------------------------------------------------------------------ NONE

    function test_none_requestExit_toLocked() public {
        assertEq(_state(alice), NONE);
        (uint64 nonce, uint64 unlockAt, uint64 expiresAt) = _toLocked();
        assertEq(nonce, 1);
        assertEq(unlockAt, T0 + 14 days);
        assertEq(expiresAt, T0 + 21 days);
    }

    function test_none_executeExit_reverts() public {
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
    }

    function test_none_cancelStale_unchangedLeafBurned() public {
        uint32 leaf = _cancel(1);
        assertEq(_state(alice), NONE);
        assertTrue(vault.isUsed(rootA, leaf));
    }

    // ------------------------------------------------------------------ LOCKED

    function test_locked_requestExit_restartsClock() public {
        _toLocked();
        vm.warp(T0 + 10 days);
        (uint64 nonce, uint64 unlockAt, uint64 expiresAt) = _requestExit(alice, bob);
        assertEq(nonce, 2);
        assertEq(unlockAt, T0 + 24 days);
        assertEq(expiresAt, T0 + 31 days);
        assertEq(_state(alice), LOCKED);
        vm.warp(T0 + 14 days); // the first request's unlock time no longer applies
        assertEq(_state(alice), LOCKED);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitLocked.selector, unlockAt));
        vault.executeExit();
    }

    function test_locked_cancelMatching_toNone() public {
        (uint64 nonce,,) = _toLocked();
        _cancel(nonce);
        assertEq(_state(alice), NONE);
    }

    function test_locked_cancelStale_unchanged() public {
        (uint64 nonce,,) = _toLocked();
        uint32 leaf = _cancel(nonce + 5);
        assertEq(_state(alice), LOCKED);
        assertTrue(vault.isUsed(rootA, leaf));
        (, PqGuard.Exit memory e) = vault.exitState(alice);
        assertEq(e.nonce, nonce);
    }

    function test_locked_rotate_toNone() public {
        _toLocked();
        _rotate();
        assertEq(_state(alice), NONE);
    }

    function test_locked_timeBoundary_toOpen() public {
        (, uint64 unlockAt,) = _toLocked();
        vm.warp(unlockAt - 1);
        assertEq(_state(alice), LOCKED);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitLocked.selector, unlockAt));
        vault.executeExit();
        vm.warp(unlockAt);
        assertEq(_state(alice), OPEN);
    }

    // ------------------------------------------------------------------ OPEN

    function test_open_executeAtUnlock_toClosed() public {
        (uint64 nonce, uint64 unlockAt,) = _toOpen();
        assertEq(block.timestamp, unlockAt);
        vm.expectEmit(address(vault));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        vault.executeExit();
        assertTrue(vault.closed(alice));
        assertTrue(vault.rootRetired(rootA));
        assertEq(tok.balanceOf(carol), 1000);
        assertEq(_state(alice), NONE);
    }

    function test_open_executeAtExpiresMinusOne_toClosed() public {
        (, uint64 unlockAt, uint64 expiresAt) = _toLocked();
        vm.warp(expiresAt - 1);
        assertGt(block.timestamp, unlockAt);
        assertEq(_state(alice), OPEN);
        vm.prank(alice);
        vault.executeExit();
        assertTrue(vault.closed(alice));
    }

    function test_open_cancel_toNone() public {
        (uint64 nonce,,) = _toOpen();
        _cancel(nonce);
        assertEq(_state(alice), NONE);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
    }

    function test_open_cancelStale_unchanged() public {
        (uint64 nonce,,) = _toOpen();
        _cancel(nonce - 1);
        assertEq(_state(alice), OPEN);
    }

    function test_open_rotate_toNone() public {
        _toOpen();
        _rotate();
        assertEq(_state(alice), NONE);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
    }

    function test_open_requestExit_toLocked() public {
        (uint64 nonce,,) = _toOpen();
        (uint64 nonce2, uint64 unlockAt2,) = _requestExit(alice, bob);
        assertEq(nonce2, nonce + 1);
        assertEq(unlockAt2, block.timestamp + 14 days);
        assertEq(_state(alice), LOCKED);
    }

    function test_open_timeBoundary_toExpired() public {
        (,, uint64 expiresAt) = _toOpen();
        vm.warp(expiresAt - 1);
        assertEq(_state(alice), OPEN);
        vm.warp(expiresAt);
        assertEq(_state(alice), EXPIRED);
    }

    // ------------------------------------------------------------------ EXPIRED (behaves as NONE)

    function test_expired_executeExit_reverts() public {
        (,, uint64 expiresAt) = _toExpired();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitExpired.selector, expiresAt));
        vault.executeExit();
        vm.warp(expiresAt + 365 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitExpired.selector, expiresAt));
        vault.executeExit();
    }

    function test_expired_requestExit_toLocked() public {
        (uint64 nonce,,) = _toExpired();
        (uint64 nonce2,,) = _requestExit(alice, carol);
        assertEq(nonce2, nonce + 1);
        assertEq(_state(alice), LOCKED);
    }

    function test_expired_cancelStale_unchanged() public {
        (uint64 nonce,,) = _toExpired();
        _cancel(nonce + 1);
        assertEq(_state(alice), EXPIRED);
    }

    function test_expired_cancelMatching_toNone() public {
        (uint64 nonce,,) = _toExpired();
        _cancel(nonce);
        assertEq(_state(alice), NONE);
    }

    function test_expired_rotate_toNone() public {
        _toExpired();
        _rotate();
        assertEq(_state(alice), NONE);
    }

    // ------------------------------------------------------------------ CLOSED: only claimClosed

    function test_closed_onlyClaimClosed() public {
        _toOpen();
        vm.prank(alice);
        vault.executeExit();
        assertTrue(vault.closed(alice));

        vm.startPrank(alice);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        vault.setRoot(keccak256("fresh"));
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.requestExit(carol);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        vault.executeExit();
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.deposit(address(tok), 1);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.depositNative{value: 1}();
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.withdraw(address(tok), bob, 1, 0, "");
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.rotateRoot(keccak256("fresh"), 0, "", 0, "");
        vm.stopPrank();
        // a cancel signature from the old tree is useless now
        bytes memory sig = _cancelSig(MASTER_A, 0, alice, 1, 900);
        vm.expectRevert(PqGuard.NoRoot.selector);
        vault.cancelExit(alice, 1, 900, sig);
        // claimClosed is the one path left (nothing left to claim after a full exit)
        vm.prank(alice);
        vm.expectRevert(SableVault.ZeroAmount.selector);
        vault.claimClosed(address(tok), alice);
        assertEq(_state(alice), NONE);
        assertTrue(vault.closed(alice));
    }
}
