// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, stdStorage, StdStorage} from "forge-std/Test.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {TestMarginGuard} from "./utils/TestMarginGuard.sol";

/// kat/digests.json (Q10.4): the vault's view functions, deployed at the KAT address on the KAT chain id, return
/// the Python-computed digests. The margin rows are checked through a PqGuard inheritor with the margin tags.
contract DigestKatTest is Test {
    using stdStorage for StdStorage;

    string json;
    WotsVerifier verifier;
    address owner = makeAddr("owner");

    function setUp() public {
        json = vm.readFile("../../kat/digests.json");
        verifier = new WotsVerifier();
    }

    function _s(string memory sec, uint256 i, string memory f) internal pure returns (string memory) {
        return string.concat(".", sec, "[", vm.toString(i), "].", f);
    }

    function _count(string memory sec) internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(".", sec, "[", vm.toString(n), "]"))) ++n;
    }

    function _deploy(string memory what, address at, uint256 chainId) internal {
        vm.chainId(chainId);
        deployCodeTo(what, abi.encode(address(verifier), owner), at);
    }

    function _deployGuard(address at, uint256 chainId) internal {
        vm.chainId(chainId);
        deployCodeTo("TestMarginGuard.sol:TestMarginGuard", abi.encode(address(verifier)), at);
    }

    function _setRootOf(address c, address account, bytes32 root) internal {
        stdstore.target(c).sig("rootOf(address)").with_key(account).checked_write(root);
        assertEq(PqGuard(c).rootOf(account), root);
    }

    function test_kat_tags() public {
        _deploy("SableVault.sol:SableVault", address(0xc1), 4663);
        SableVault v = SableVault(payable(address(0xc1)));
        assertEq(v.WITHDRAW_TAG(), vm.parseJsonBytes32(json, ".tags.WITHDRAW_TAG.hash"));
        assertEq(v.ROTATE_TAG(), vm.parseJsonBytes32(json, ".tags.ROTATE_TAG.hash"));
        assertEq(v.CANCEL_TAG(), vm.parseJsonBytes32(json, ".tags.CANCEL_TAG.hash"));
        _deployGuard(address(0xd1), 4663);
        TestMarginGuard g = TestMarginGuard(address(0xd1));
        assertEq(g.MARGIN_WITHDRAW_TAG(), vm.parseJsonBytes32(json, ".tags.MARGIN_WITHDRAW_TAG.hash"));
        assertEq(g.MARGIN_ROTATE_TAG(), vm.parseJsonBytes32(json, ".tags.MARGIN_ROTATE_TAG.hash"));
        assertEq(g.MARGIN_CANCEL_TAG(), vm.parseJsonBytes32(json, ".tags.MARGIN_CANCEL_TAG.hash"));
    }

    function test_kat_withdrawDigest() public {
        uint256 n = _count("withdraw");
        assertEq(n, 3);
        for (uint256 i; i < n; ++i) {
            address at = vm.parseJsonAddress(json, _s("withdraw", i, "vault"));
            _deploy("SableVault.sol:SableVault", at, vm.parseJsonUint(json, _s("withdraw", i, "chainId")));
            address account = vm.parseJsonAddress(json, _s("withdraw", i, "account"));
            _setRootOf(at, account, vm.parseJsonBytes32(json, _s("withdraw", i, "root")));
            bytes32 got = SableVault(payable(at))
                .withdrawDigest(
                    account,
                    vm.parseJsonAddress(json, _s("withdraw", i, "token")),
                    vm.parseJsonAddress(json, _s("withdraw", i, "to")),
                    vm.parseJsonUint(json, _s("withdraw", i, "amount")),
                    uint32(vm.parseJsonUint(json, _s("withdraw", i, "leaf")))
                );
            assertEq(got, vm.parseJsonBytes32(json, _s("withdraw", i, "digest")));
        }
    }

    function test_kat_rotateDigest() public {
        uint256 n = _count("rotate");
        assertEq(n, 2);
        for (uint256 i; i < n; ++i) {
            address at = vm.parseJsonAddress(json, _s("rotate", i, "vault"));
            _deploy("SableVault.sol:SableVault", at, vm.parseJsonUint(json, _s("rotate", i, "chainId")));
            bytes32 got = SableVault(payable(at))
                .rotateDigest(
                    vm.parseJsonAddress(json, _s("rotate", i, "account")),
                    vm.parseJsonBytes32(json, _s("rotate", i, "oldRoot")),
                    vm.parseJsonBytes32(json, _s("rotate", i, "newRoot"))
                );
            assertEq(got, vm.parseJsonBytes32(json, _s("rotate", i, "digest")));
        }
    }

    function test_kat_cancelDigest() public {
        uint256 n = _count("cancel");
        assertEq(n, 2);
        for (uint256 i; i < n; ++i) {
            address at = vm.parseJsonAddress(json, _s("cancel", i, "vault"));
            _deploy("SableVault.sol:SableVault", at, vm.parseJsonUint(json, _s("cancel", i, "chainId")));
            address account = vm.parseJsonAddress(json, _s("cancel", i, "account"));
            _setRootOf(at, account, vm.parseJsonBytes32(json, _s("cancel", i, "root")));
            bytes32 got = SableVault(payable(at))
                .cancelDigest(account, uint64(vm.parseJsonUint(json, _s("cancel", i, "exitNonce"))));
            assertEq(got, vm.parseJsonBytes32(json, _s("cancel", i, "digest")));
        }
    }

    function test_kat_marginDigests_viaPqGuard() public {
        for (uint256 i; i < _count("marginWithdraw"); ++i) {
            address at = vm.parseJsonAddress(json, _s("marginWithdraw", i, "perps"));
            _deployGuard(at, vm.parseJsonUint(json, _s("marginWithdraw", i, "chainId")));
            address account = vm.parseJsonAddress(json, _s("marginWithdraw", i, "account"));
            _setRootOf(at, account, vm.parseJsonBytes32(json, _s("marginWithdraw", i, "root")));
            bytes32 got = TestMarginGuard(at)
                .marginWithdrawDigest(
                    account,
                    vm.parseJsonAddress(json, _s("marginWithdraw", i, "token")),
                    vm.parseJsonAddress(json, _s("marginWithdraw", i, "to")),
                    vm.parseJsonUint(json, _s("marginWithdraw", i, "amount")),
                    uint32(vm.parseJsonUint(json, _s("marginWithdraw", i, "leaf")))
                );
            assertEq(got, vm.parseJsonBytes32(json, _s("marginWithdraw", i, "digest")));
        }
        for (uint256 i; i < _count("marginRotate"); ++i) {
            address at = vm.parseJsonAddress(json, _s("marginRotate", i, "perps"));
            _deployGuard(at, vm.parseJsonUint(json, _s("marginRotate", i, "chainId")));
            bytes32 got = TestMarginGuard(at)
                .marginRotateDigest(
                    vm.parseJsonAddress(json, _s("marginRotate", i, "account")),
                    vm.parseJsonBytes32(json, _s("marginRotate", i, "oldRoot")),
                    vm.parseJsonBytes32(json, _s("marginRotate", i, "newRoot"))
                );
            assertEq(got, vm.parseJsonBytes32(json, _s("marginRotate", i, "digest")));
        }
        for (uint256 i; i < _count("marginCancel"); ++i) {
            address at = vm.parseJsonAddress(json, _s("marginCancel", i, "perps"));
            _deployGuard(at, vm.parseJsonUint(json, _s("marginCancel", i, "chainId")));
            address account = vm.parseJsonAddress(json, _s("marginCancel", i, "account"));
            _setRootOf(at, account, vm.parseJsonBytes32(json, _s("marginCancel", i, "root")));
            bytes32 got = TestMarginGuard(at)
                .marginCancelDigest(account, uint64(vm.parseJsonUint(json, _s("marginCancel", i, "exitNonce"))));
            assertEq(got, vm.parseJsonBytes32(json, _s("marginCancel", i, "digest")));
        }
    }

    /// The `_beforeExitExecute` hook runs after the time checks and blocks the exit without changing state.
    function test_marginGuard_exitHook() public {
        TestMarginGuard g = new TestMarginGuard(verifier);
        address a = makeAddr("trader");
        vm.startPrank(a);
        g.setRoot(keccak256("r"));
        g.requestExit(a);
        g.setOpenPositions(2);
        vm.expectRevert(abi.encodeWithSelector(PqGuard.ExitLocked.selector, uint64(block.timestamp + 14 days)));
        g.executeExit();
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(abi.encodeWithSelector(TestMarginGuard.OpenPositions.selector, 2));
        g.executeExit();
        assertFalse(g.closed(a));
        g.setOpenPositions(0);
        g.executeExit();
        vm.stopPrank();
        assertTrue(g.closed(a));
        assertEq(g.paidOut(a), 1);
        assertTrue(g.rootRetired(keccak256("r")));
    }
}
