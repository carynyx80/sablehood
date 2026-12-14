// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SableRebates} from "../../src/token/SableRebates.sol";
import {TestSats} from "./utils/TestSats.sol";

contract SableRebatesTest is Test {
    TestSats sats;
    SableRebates rb;
    address governor = makeAddr("governor");
    address poster = makeAddr("poster");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    event RebatePosterSet(address indexed poster);
    event RootPosted(uint256 indexed epoch, bytes32 root, uint256 total);
    event Claimed(uint256 indexed epoch, address indexed account, uint256 amount, address submitter);

    function setUp() public {
        sats = new TestSats();
        rb = new SableRebates(sats, governor, poster);
        sats.mint(address(rb), 1e15);
    }

    // ------------------------------------------------------------------ merkle helpers (sorted pairs)
    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _root(bytes32[] memory leaves) internal pure returns (bytes32) {
        uint256 n = leaves.length;
        bytes32[] memory level = leaves;
        while (n > 1) {
            uint256 m = (n + 1) / 2;
            bytes32[] memory next = new bytes32[](m);
            for (uint256 i = 0; i < m; ++i) {
                next[i] = 2 * i + 1 < n ? _hashPair(level[2 * i], level[2 * i + 1]) : level[2 * i];
            }
            level = next;
            n = m;
        }
        return level[0];
    }

    function _proof(bytes32[] memory leaves, uint256 idx) internal pure returns (bytes32[] memory proof) {
        bytes32[] memory tmp = new bytes32[](32);
        uint256 len;
        uint256 n = leaves.length;
        bytes32[] memory level = leaves;
        while (n > 1) {
            uint256 sib = idx ^ 1;
            if (sib < n) tmp[len++] = level[sib];
            uint256 m = (n + 1) / 2;
            bytes32[] memory next = new bytes32[](m);
            for (uint256 i = 0; i < m; ++i) {
                next[i] = 2 * i + 1 < n ? _hashPair(level[2 * i], level[2 * i + 1]) : level[2 * i];
            }
            level = next;
            n = m;
            idx /= 2;
        }
        proof = new bytes32[](len);
        for (uint256 i = 0; i < len; ++i) {
            proof[i] = tmp[i];
        }
    }

    function _twoLeafEpoch() internal returns (bytes32[] memory leaves) {
        leaves = new bytes32[](2);
        leaves[0] = rb.leaf(1, alice, 100);
        leaves[1] = rb.leaf(1, bob, 50);
        vm.prank(poster);
        rb.postRoot(1, _root(leaves), 150);
    }

    // ------------------------------------------------------------------ constructor / poster
    function test_constructor() public {
        assertEq(address(rb.sats()), address(sats));
        assertEq(rb.governor(), governor);
        assertEq(rb.rebatePoster(), poster);
        assertEq(rb.lastEpoch(), 0);
        vm.expectRevert(SableRebates.ZeroAddress.selector);
        new SableRebates(IERC20(address(0)), governor, poster);
        vm.expectRevert(SableRebates.ZeroAddress.selector);
        new SableRebates(sats, address(0), poster);
        vm.expectEmit(true, true, true, true);
        emit RebatePosterSet(address(0));
        new SableRebates(sats, governor, address(0));
    }

    function test_setRebatePoster() public {
        vm.expectRevert(SableRebates.NotGovernor.selector);
        rb.setRebatePoster(alice);
        vm.expectEmit(true, true, true, true);
        emit RebatePosterSet(alice);
        vm.prank(governor);
        rb.setRebatePoster(alice);
        assertEq(rb.rebatePoster(), alice);
        vm.prank(poster);
        vm.expectRevert(SableRebates.NotPoster.selector);
        rb.postRoot(1, bytes32(uint256(1)), 1);
    }

    function test_zeroPosterCannotPost() public {
        vm.prank(governor);
        rb.setRebatePoster(address(0));
        vm.prank(address(0));
        vm.expectRevert(SableRebates.NotPoster.selector);
        rb.postRoot(1, bytes32(uint256(1)), 1);
    }

    // ------------------------------------------------------------------ postRoot
    function test_postRoot() public {
        vm.startPrank(poster);
        vm.expectRevert(abi.encodeWithSelector(SableRebates.WrongEpoch.selector, 2, 1));
        rb.postRoot(2, bytes32(uint256(1)), 1);
        vm.expectRevert(SableRebates.ZeroRoot.selector);
        rb.postRoot(1, bytes32(0), 1);
        vm.expectRevert(SableRebates.ZeroTotal.selector);
        rb.postRoot(1, bytes32(uint256(1)), 0);
        vm.expectEmit(true, true, true, true);
        emit RootPosted(1, bytes32(uint256(7)), 9);
        rb.postRoot(1, bytes32(uint256(7)), 9);
        vm.expectRevert(abi.encodeWithSelector(SableRebates.WrongEpoch.selector, 1, 2));
        rb.postRoot(1, bytes32(uint256(8)), 9);
        rb.postRoot(2, bytes32(uint256(8)), 9);
        vm.stopPrank();
        (bytes32 root, uint256 total, uint256 claimed, uint64 postedAt) = rb.epochs(1);
        assertEq(root, bytes32(uint256(7)));
        assertEq(total, 9);
        assertEq(claimed, 0);
        assertEq(postedAt, block.timestamp);
        assertEq(rb.lastEpoch(), 2);
    }

    // ------------------------------------------------------------------ claim
    function test_leafEncoding() public view {
        assertEq(rb.leaf(3, alice, 5), keccak256(bytes.concat(keccak256(abi.encode(uint256(3), alice, uint256(5))))));
    }

    function test_claim() public {
        bytes32[] memory leaves = _twoLeafEpoch();
        bytes32[] memory p = _proof(leaves, 0);
        vm.expectEmit(true, true, true, true);
        emit Claimed(1, alice, 100, bob);
        vm.prank(bob); // anyone can submit; funds go to the account
        rb.claim(1, alice, 100, p);
        assertEq(sats.balanceOf(alice), 100);
        assertTrue(rb.isClaimed(1, alice));
        (,, uint256 claimed,) = rb.epochs(1);
        assertEq(claimed, 100);

        vm.expectRevert(abi.encodeWithSelector(SableRebates.AlreadyClaimed.selector, 1, alice));
        rb.claim(1, alice, 100, p);
        rb.claim(1, bob, 50, _proof(leaves, 1));
        assertEq(sats.balanceOf(bob), 50);
    }

    function test_claim_reverts() public {
        bytes32[] memory leaves = _twoLeafEpoch();
        bytes32[] memory p = _proof(leaves, 0);
        vm.expectRevert(abi.encodeWithSelector(SableRebates.UnknownEpoch.selector, 2));
        rb.claim(2, alice, 100, p);
        vm.expectRevert(SableRebates.InvalidProof.selector);
        rb.claim(1, alice, 101, p);
        vm.expectRevert(SableRebates.InvalidProof.selector);
        rb.claim(1, bob, 100, p);
        vm.expectRevert(SableRebates.InvalidProof.selector);
        rb.claim(1, alice, 100, new bytes32[](0));
    }

    function test_claim_crossEpochReplayRejected() public {
        bytes32[] memory leaves = _twoLeafEpoch();
        vm.prank(poster);
        rb.postRoot(2, _root(leaves), 150); // same root reposted for epoch 2
        vm.expectRevert(SableRebates.InvalidProof.selector);
        rb.claim(2, alice, 100, _proof(leaves, 0));
    }

    function test_claim_exceedsTotal() public {
        bytes32[] memory leaves = new bytes32[](2);
        leaves[0] = rb.leaf(1, alice, 100);
        leaves[1] = rb.leaf(1, bob, 50);
        vm.prank(poster);
        rb.postRoot(1, _root(leaves), 120); // poster under-declared the total
        rb.claim(1, alice, 100, _proof(leaves, 0));
        vm.expectRevert(abi.encodeWithSelector(SableRebates.ExceedsEpochTotal.selector, 1));
        rb.claim(1, bob, 50, _proof(leaves, 1));
    }

    function test_claim_underfunded() public {
        SableRebates empty = new SableRebates(sats, governor, poster);
        bytes32[] memory leaves = new bytes32[](1);
        leaves[0] = empty.leaf(1, alice, 10);
        vm.prank(poster);
        empty.postRoot(1, leaves[0], 10);
        vm.expectRevert();
        empty.claim(1, alice, 10, new bytes32[](0));
        sats.mint(address(empty), 10);
        empty.claim(1, alice, 10, new bytes32[](0));
        assertEq(sats.balanceOf(alice), 10);
    }

    function testFuzz_claims(uint256 seed, uint8 nRaw, uint8 pickRaw) public {
        uint256 n = bound(nRaw, 1, 40);
        address[] memory accts = new address[](n);
        uint256[] memory amts = new uint256[](n);
        bytes32[] memory leaves = new bytes32[](n);
        uint256 total;
        for (uint256 i = 0; i < n; ++i) {
            accts[i] = address(uint160(uint256(keccak256(abi.encode(seed, i)))));
            amts[i] = uint256(keccak256(abi.encode(seed, i, "amt"))) % 1e10 + 1;
            total += amts[i];
            leaves[i] = rb.leaf(1, accts[i], amts[i]);
        }
        vm.prank(poster);
        rb.postRoot(1, _root(leaves), total);
        uint256 pick = bound(pickRaw, 0, n - 1);
        bytes32[] memory p = _proof(leaves, pick);
        // wrong amount fails
        vm.expectRevert(SableRebates.InvalidProof.selector);
        rb.claim(1, accts[pick], amts[pick] + 1, p);
        // everyone claims exactly once
        for (uint256 i = 0; i < n; ++i) {
            rb.claim(1, accts[i], amts[i], _proof(leaves, i));
            assertEq(sats.balanceOf(accts[i]), amts[i]);
        }
        vm.expectRevert(abi.encodeWithSelector(SableRebates.AlreadyClaimed.selector, 1, accts[pick]));
        rb.claim(1, accts[pick], amts[pick], p);
        (,, uint256 claimed,) = rb.epochs(1);
        assertEq(claimed, total);
    }
}
