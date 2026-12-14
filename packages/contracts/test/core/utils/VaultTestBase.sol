// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PqTestBase} from "./PqTestBase.sol";
import {WotsVerifier} from "../../../src/core/WotsVerifier.sol";
import {SableVault} from "../../../src/core/SableVault.sol";
import {PqGuard} from "../../../src/core/PqGuard.sol";
import {TestToken} from "./TestTokens.sol";

abstract contract VaultTestBase is PqTestBase {
    WotsVerifier internal verifier;
    SableVault internal vault;
    TestToken internal tok;
    TestToken internal tok2;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal relayer = makeAddr("relayer");

    uint256 internal constant T0 = 1_750_000_000;

    // Vault events (Q7.2).
    event RootSet(address indexed account, bytes32 indexed root);
    event RootRotated(address indexed account, bytes32 indexed oldRoot, bytes32 indexed newRoot);
    event RootRetired(address indexed account, bytes32 indexed root);
    event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action);
    event Deposited(address indexed account, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, address to, uint256 amount, uint32 leaf);
    event ExitRequested(address indexed account, uint64 indexed nonce, address to, uint64 unlockAt, uint64 expiresAt);
    event ExitCancelled(address indexed account, uint64 indexed nonce, uint32 leaf, bool wasPending);
    event ExitExecuted(address indexed account, uint64 indexed nonce, address to);
    event ExitTransfer(address indexed account, address indexed token, address to, uint256 amount, bool ok);
    event ClosedClaim(address indexed account, address indexed token, address to, uint256 amount);
    event SurplusSwept(address indexed token, address to, uint256 amount);

    function setUp() public virtual {
        vm.warp(T0);
        verifier = new WotsVerifier();
        vault = new SableVault(verifier, owner);
        tok = new TestToken("TOK");
        tok2 = new TestToken("TOK2");
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
    }

    // ------------------------------------------------------------------ roots / signatures

    function _root(bytes32 master, uint32 epoch) internal returns (bytes32) {
        return _treeRoot(master, address(vault), epoch);
    }

    function _sign(bytes32 master, uint32 epoch, uint32 leaf, bytes32 d) internal returns (bytes memory sig) {
        (, sig) = _wots(master, address(vault), epoch, leaf, d);
    }

    function _withdrawSig(
        bytes32 master,
        uint32 epoch,
        address account,
        address token,
        address to,
        uint256 amount,
        uint32 leaf
    ) internal returns (bytes memory) {
        return _sign(master, epoch, leaf, vault.withdrawDigest(account, token, to, amount, leaf));
    }

    function _cancelSig(bytes32 master, uint32 epoch, address account, uint64 nonce, uint32 leaf)
        internal
        returns (bytes memory)
    {
        return _sign(master, epoch, leaf, vault.cancelDigest(account, nonce));
    }

    // ------------------------------------------------------------------ actions

    function _setRoot(address account, bytes32 r) internal {
        vm.prank(account);
        vault.setRoot(r);
    }

    /// Registers alice with (MASTER_A, epoch 0) and returns the root.
    function _aliceRoot() internal returns (bytes32 r) {
        r = _root(MASTER_A, 0);
        _setRoot(alice, r);
    }

    function _deposit(address account, TestToken t, uint256 amount) internal {
        t.mint(account, amount);
        vm.startPrank(account);
        t.approve(address(vault), amount);
        vault.deposit(address(t), amount);
        vm.stopPrank();
    }

    function _depositNative(address account, uint256 amount) internal {
        vm.deal(account, account.balance + amount);
        vm.prank(account);
        vault.depositNative{value: amount}();
    }

    function _requestExit(address account, address to)
        internal
        returns (uint64 nonce, uint64 unlockAt, uint64 expiresAt)
    {
        vm.prank(account);
        vault.requestExit(to);
        PqGuard.Exit memory e;
        (, e) = vault.exitState(account);
        return (e.nonce, e.unlockAt, e.expiresAt);
    }

    /// Request + warp to unlock + execute; returns the exit nonce.
    function _closeAccount(address account, address to) internal returns (uint64 nonce) {
        uint64 unlockAt;
        (nonce, unlockAt,) = _requestExit(account, to);
        vm.warp(unlockAt);
        vm.prank(account);
        vault.executeExit();
    }

    function _state(address account) internal view returns (uint8 s) {
        (s,) = vault.exitState(account);
    }
}
