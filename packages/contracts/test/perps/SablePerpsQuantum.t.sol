// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SablePerpsBase} from "./SablePerpsBase.sol";
import {PqTestBase} from "../core/utils/PqTestBase.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";

/// @notice Appendix-Q-style margin quantum mode of SablePerps with real WOTS+ signatures from the TypeScript signer
///         (packages/wots/bin/sign.mjs via vm.ffi). Run with `FOUNDRY_PROFILE=ffi`; skipped otherwise.
contract SablePerpsQuantumTest is SablePerpsBase, PqTestBase {
    bytes32 internal rootA0;

    function setUp() public override {
        _requireFfi();
        super.setUp();
        rootA0 = _treeRoot(MASTER_A, address(perps), 0);
    }

    // ------------------------------------------------------------------ helpers

    function _signWithdraw(bytes32 master, uint32 epoch, address account, address to, uint256 amount, uint32 leaf)
        internal
        returns (bytes memory sig)
    {
        bytes32 d = views.marginWithdrawDigest(account, address(sats), to, amount, leaf);
        (, sig) = _wots(master, address(perps), epoch, leaf, d);
    }

    function _withdrawKeyed(address account, address to, uint256 amount, uint32 leaf, bytes memory sig) internal {
        vm.prank(account);
        perps.withdrawCollateral(to, amount, leaf, sig);
    }

    // ------------------------------------------------------------------ withdraw with key

    function test_q_withdrawWithKey() public {
        _deposit(alice, 5e6);
        vm.prank(alice);
        perps.setRoot(rootA0);

        // Q: once a root is set, the wallet alone cannot move collateral out
        vm.prank(alice);
        vm.expectRevert(SablePerps.QuantumModeOn.selector);
        perps.withdrawCollateral(alice, 1);

        bytes memory sig = _signWithdraw(MASTER_A, 0, alice, bob, 2e6, 5);
        uint256 before = sats.balanceOf(bob);
        vm.expectEmit(address(perps));
        emit KeyUsed(rootA0, 5, 1);
        vm.expectEmit(address(perps));
        emit CollateralWithdrawn(alice, bob, 2e6, true, 5);
        _withdrawKeyed(alice, bob, 2e6, 5, sig);
        assertEq(sats.balanceOf(bob) - before, 2e6);
        assertEq(perps.freeCollateral(alice), 3e6);
        assertTrue(perps.isUsed(rootA0, 5));
        assertEq(perps.usedCount(rootA0), 1);

        // a one-time key cannot be replayed
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, rootA0, uint32(5)));
        perps.withdrawCollateral(bob, 2e6, 5, sig);

        // the signature binds to / amount / leaf: any change fails and burns nothing
        bytes memory sig6 = _signWithdraw(MASTER_A, 0, alice, bob, 1e6, 6);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(carol, 1e6, 6, sig6);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(bob, 1e6 + 1, 6, sig6);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(bob, 1e6, 7, sig6);
        vm.stopPrank();
        assertFalse(perps.isUsed(rootA0, 6));
        _withdrawKeyed(alice, bob, 1e6, 6, sig6);
        assertEq(perps.freeCollateral(alice), 2e6);

        // the key of another account (other master) does not open alice's margin
        bytes memory sigB = _signWithdraw(MASTER_B, 0, alice, bob, 1e6, 8);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(bob, 1e6, 8, sigB);

        // only the account itself submits its withdrawals: the same signature from bob debits bob (and fails there)
        bytes memory sig9 = _signWithdraw(MASTER_A, 0, alice, bob, 1e6, 9);
        vm.prank(bob);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.withdrawCollateral(bob, 1e6, 9, sig9);
        _assertCustody(_accts());
    }

    function test_q_withdrawDoesNotTouchPositionCollateral() public {
        vm.prank(alice);
        perps.setRoot(rootA0);
        _open(alice, BTC, true, 10_000e18, 1e6);
        bytes memory sig = _signWithdraw(MASTER_A, 0, alice, alice, 1, 3);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.InsufficientFreeCollateral.selector, 0, 1));
        perps.withdrawCollateral(alice, 1, 3, sig);
        // trading (open / close) never needs the key; only collateral leaving the contract does
        _close(alice, BTC);
        uint256 free = perps.freeCollateral(alice);
        assertGt(free, 0);
        bytes memory sigAll = _signWithdraw(MASTER_A, 0, alice, alice, free, 4);
        _withdrawKeyed(alice, alice, free, 4, sigAll);
        assertEq(perps.freeCollateral(alice), 0);
    }

    // ------------------------------------------------------------------ rotate

    function test_q_rotate() public {
        _deposit(alice, 5e6);
        vm.prank(alice);
        perps.setRoot(rootA0);
        bytes32 rootA1 = _treeRoot(MASTER_A, address(perps), 1);
        bytes32 d = views.marginRotateDigest(alice, rootA0, rootA1);
        (, bytes memory oldSig) = _wots(MASTER_A, address(perps), 0, 10, d);
        (, bytes memory newSig) = _wots(MASTER_A, address(perps), 1, 0, d);

        // a pending exit is cancelled by the rotation
        vm.prank(alice);
        perps.requestExit(carol);

        vm.expectEmit(address(perps));
        emit KeyUsed(rootA0, 10, 2);
        vm.expectEmit(address(perps));
        emit KeyUsed(rootA1, 0, 3);
        vm.expectEmit(address(perps));
        emit ExitCancelled(alice, 1, 10, true);
        vm.expectEmit(address(perps));
        emit RootRotated(alice, rootA0, rootA1);
        vm.expectEmit(address(perps));
        emit RootRetired(alice, rootA0);
        vm.prank(alice);
        perps.rotateRoot(rootA1, 10, oldSig, 0, newSig);
        assertEq(perps.rootOf(alice), rootA1);
        assertTrue(perps.rootRetired(rootA0));
        (uint8 st,) = perps.exitState(alice);
        assertEq(st, 0);

        // the old tree no longer opens the margin account
        bytes memory oldW = _signWithdraw(MASTER_A, 0, alice, alice, 1e6, 11);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(alice, 1e6, 11, oldW);
        // the new one does (and the digest commits to the new root)
        bytes memory newW = _signWithdraw(MASTER_A, 1, alice, alice, 1e6, 11);
        _withdrawKeyed(alice, alice, 1e6, 11, newW);
        assertEq(perps.freeCollateral(alice), 4e6);

        // the retired root cannot be registered by anyone
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, rootA0));
        perps.setRoot(rootA0);
    }

    function test_q_rotate_needsBothTrees() public {
        vm.prank(alice);
        perps.setRoot(rootA0);
        bytes32 rootA1 = _treeRoot(MASTER_A, address(perps), 1);
        bytes32 d = views.marginRotateDigest(alice, rootA0, rootA1);
        (, bytes memory oldSig) = _wots(MASTER_A, address(perps), 0, 12, d);
        // new-tree signature from a different tree: rejected, nothing changes
        (, bytes memory wrongNew) = _wots(MASTER_B, address(perps), 0, 0, d);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.rotateRoot(rootA1, 12, oldSig, 0, wrongNew);
        assertEq(perps.rootOf(alice), rootA0);
        assertFalse(perps.isUsed(rootA0, 12));
        // rotating onto the current root is refused
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.RootUnavailable.selector, rootA0));
        perps.rotateRoot(rootA0, 12, oldSig, 0, wrongNew);
    }

    // ------------------------------------------------------------------ exit lifecycle

    function test_q_exitLifecycle_openPositionsBlock_thenClosedForever() public {
        vm.prank(alice);
        perps.setRoot(rootA0);
        _open(alice, BTC, true, 10_000e18, 1e6);
        _deposit(alice, 3e6);

        vm.prank(alice);
        uint64 nonce = perps.requestExit(carol);
        vm.warp(block.timestamp + 14 days);
        _pushPrices();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SablePerps.OpenPositions.selector, 1));
        perps.executeExit();

        // the open position can still be closed with the wallet during the exit window
        _close(alice, BTC);
        uint256 free = perps.freeCollateral(alice);
        uint256 before = sats.balanceOf(carol);
        vm.expectEmit(address(perps));
        emit RootRetired(alice, rootA0);
        vm.expectEmit(address(perps));
        emit ExitPayout(alice, carol, free, true);
        vm.expectEmit(address(perps));
        emit ExitExecuted(alice, nonce, carol);
        vm.prank(alice);
        perps.executeExit();
        assertEq(sats.balanceOf(carol) - before, free);
        assertEq(perps.freeCollateral(alice), 0);
        assertTrue(perps.closed(alice));

        // closed is permanent: no fresh root, no deposit, no order, no keyed withdrawal
        bytes32 rootA1 = _treeRoot(MASTER_A, address(perps), 1);
        vm.startPrank(alice);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.setRoot(rootA1);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.depositCollateral(1);
        vm.expectRevert(PqGuard.AccountClosed.selector);
        perps.requestOrder(BTC, true, 10_000e18, 1e6, type(uint256).max, MIN_FEE, SablePerps.OrderKind.MarketIncrease);
        vm.expectRevert(PqGuard.NoRoot.selector);
        perps.withdrawCollateral(alice, 1, 0, "");
        vm.stopPrank();
        _assertCustody(_accts());
    }

    function test_q_cancelExit_byThirdPartyWithKey() public {
        vm.prank(alice);
        perps.setRoot(rootA0);
        _deposit(alice, 1e6);
        vm.prank(alice);
        uint64 nonce = perps.requestExit(alice);

        // a stale nonce burns the leaf but leaves the pending exit in place
        (, bytes memory staleSig) = _wots(MASTER_A, address(perps), 0, 20, views.marginCancelDigest(alice, nonce + 1));
        vm.expectEmit(address(perps));
        emit ExitCancelled(alice, nonce + 1, 20, false);
        vm.prank(carol);
        assertFalse(perps.cancelExit(alice, nonce + 1, 20, staleSig));
        assertTrue(perps.isUsed(rootA0, 20));

        // the key holder (anyone relaying the signature) cancels a hijacked wallet's exit
        (, bytes memory sig) = _wots(MASTER_A, address(perps), 0, 21, views.marginCancelDigest(alice, nonce));
        vm.expectEmit(address(perps));
        emit KeyUsed(rootA0, 21, 4);
        vm.expectEmit(address(perps));
        emit ExitCancelled(alice, nonce, 21, true);
        vm.prank(carol);
        assertTrue(perps.cancelExit(alice, nonce, 21, sig));
        vm.warp(block.timestamp + 14 days);
        vm.prank(alice);
        vm.expectRevert(PqGuard.NoPendingExit.selector);
        perps.executeExit();
        assertFalse(perps.closed(alice));
        assertEq(perps.freeCollateral(alice), 1e6);
    }

    function test_q_signatureBoundToContract() public {
        // a signature for this account's tree but over another contract's digest is useless here
        vm.prank(alice);
        perps.setRoot(rootA0);
        _deposit(alice, 1e6);
        bytes32 foreign = keccak256(
            abi.encode(
                perps.MARGIN_WITHDRAW_TAG(),
                block.chainid,
                address(0xBEEF),
                alice,
                rootA0,
                address(sats),
                alice,
                uint256(1e6),
                uint256(30)
            )
        );
        (, bytes memory sig) = _wots(MASTER_A, address(perps), 0, 30, foreign);
        vm.prank(alice);
        vm.expectRevert(PqGuard.BadSignature.selector);
        perps.withdrawCollateral(alice, 1e6, 30, sig);
    }
}
