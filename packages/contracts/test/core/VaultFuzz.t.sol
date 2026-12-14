// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {AcceptAllVerifier} from "./utils/AcceptAllVerifier.sol";
import {TestToken} from "./utils/TestTokens.sol";

/// Vault bookkeeping fuzzers at 10,000 runs. The leaf bitmap and the balance accounting are exercised with a
/// test verifier that accepts every signature (no signer needed); signature checks themselves are covered by the
/// real-verifier suites, including the ffi fuzzer below.
contract VaultBookkeepingFuzzTest is VaultTestBase {
    SableVault v;
    bytes32 constant R = keccak256("fuzz-root");

    function setUp() public override {
        super.setUp();
        v = new SableVault(new AcceptAllVerifier(), owner);
        vm.prank(alice);
        v.setRoot(R);
    }

    function _dep(TestToken t, uint256 amount) internal {
        t.mint(alice, amount);
        vm.startPrank(alice);
        t.approve(address(v), amount);
        v.deposit(address(t), amount);
        vm.stopPrank();
    }

    function testFuzz_leafBitmap(uint32 leaf, uint32 other) public {
        leaf = uint32(bound(leaf, 0, 1023));
        other = uint32(bound(other, 0, 1023));
        vm.assume(other != leaf);
        _dep(tok, 2);
        vm.prank(alice);
        v.withdraw(address(tok), bob, 1, leaf, "");
        assertTrue(v.isUsed(R, leaf));
        assertFalse(v.isUsed(R, other));
        assertEq(v.usedCount(R), 1);
        assertEq(v.usedBitmap(R, leaf / 256), uint256(1) << (leaf % 256));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, R, leaf));
        v.withdraw(address(tok), bob, 1, leaf, "");
        vm.prank(alice);
        v.withdraw(address(tok), bob, 1, other, "");
        assertEq(v.usedCount(R), 2);
    }

    function testFuzz_leafOutOfRange_reverts(uint32 leaf) public {
        leaf = uint32(bound(leaf, 1024, type(uint32).max));
        _dep(tok, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.LeafOutOfRange.selector, leaf));
        v.withdraw(address(tok), bob, 1, leaf, "");
    }

    function testFuzz_withdraw_amountsRecipientsTokens(uint256 dep, uint256 amt, address to, bool native, uint32 leaf)
        public
    {
        dep = bound(dep, 1, type(uint128).max);
        amt = bound(amt, 1, dep);
        leaf = uint32(bound(leaf, 0, 1023));
        vm.assume(to != address(0) && to != address(v) && to.code.length == 0);
        assumeNotForgeAddress(to);
        assumeNotPrecompile(to);
        address token = native ? address(0) : address(tok);
        if (native) {
            vm.deal(alice, dep);
            vm.prank(alice);
            v.depositNative{value: dep}();
        } else {
            _dep(tok, dep);
        }
        uint256 before = native ? to.balance : tok.balanceOf(to);
        vm.prank(alice);
        v.withdraw(token, to, amt, leaf, "");
        uint256 got = (native ? to.balance : tok.balanceOf(to)) - before;
        assertEq(got, amt);
        assertEq(v.balanceOf(alice, token), dep - amt);
        assertEq(v.totalHeld(token), dep - amt);
        assertEq(v.tokensOf(alice).length, dep == amt ? 0 : 1);
        uint256 held = native ? address(v).balance : tok.balanceOf(address(v));
        assertEq(held, dep - amt);
    }

    function testFuzz_withdraw_overBalance_reverts(uint256 dep, uint256 amt) public {
        dep = bound(dep, 1, type(uint128).max);
        amt = bound(amt, dep + 1, type(uint256).max);
        _dep(tok, dep);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SableVault.InsufficientBalance.selector, dep, amt));
        v.withdraw(address(tok), bob, amt, 0, "");
    }

    function testFuzz_deposit_accounting(uint256 a, uint256 b) public {
        a = bound(a, 1, type(uint120).max);
        b = bound(b, 1, type(uint120).max);
        _dep(tok, a);
        _dep(tok2, b);
        vm.deal(alice, a);
        vm.prank(alice);
        v.depositNative{value: a}();
        assertEq(v.balanceOf(alice, address(tok)), a);
        assertEq(v.balanceOf(alice, address(tok2)), b);
        assertEq(v.totalHeld(address(0)), a);
        assertEq(v.tokensOf(alice).length, 3);
    }
}

/// Real signatures from the TS signer (vm.ffi) over fuzzed withdraw parameters.
contract VaultFfiFuzzTest is VaultTestBase {
    bytes32 rootA;

    function setUp() public override {
        super.setUp();
        _requireFfi();
        rootA = _aliceRoot();
    }

    /// forge-config: ffi.fuzz.runs = 256
    function testFuzz_ffi_withdraw(uint256 dep, uint256 amt, address to, bool native, uint32 leaf) public {
        dep = bound(dep, 1, type(uint128).max);
        amt = bound(amt, 1, dep);
        leaf = uint32(bound(leaf, 0, 1023));
        vm.assume(to != address(0) && to != address(vault) && to.code.length == 0);
        assumeNotForgeAddress(to);
        assumeNotPrecompile(to);
        address token = native ? address(0) : address(tok);
        if (native) _depositNative(alice, dep);
        else _deposit(alice, tok, dep);
        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, token, to, amt, leaf);
        uint256 before = native ? to.balance : tok.balanceOf(to);
        vm.prank(alice);
        vault.withdraw(token, to, amt, leaf, sig);
        assertEq((native ? to.balance : tok.balanceOf(to)) - before, amt);
        assertEq(vault.balanceOf(alice, token), dep - amt);
        assertTrue(vault.isUsed(rootA, leaf));
        if (dep - amt >= amt) {
            // replay of the same signature is refused even with enough balance left
            vm.prank(alice);
            vm.expectRevert(abi.encodeWithSelector(PqGuard.KeyAlreadyUsed.selector, rootA, leaf));
            vault.withdraw(token, to, amt, leaf, sig);
        }
    }
}
