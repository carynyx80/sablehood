// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {PqTestBase} from "./utils/PqTestBase.sol";

/// Pure-Solidity verifier fuzzers (10,000 runs each, from foundry.toml) around a valid KAT signature.
contract WotsFuzzTest is Test {
    WotsVerifier v;
    bytes sig;
    bytes32 digest;
    bytes32 root;
    uint32 leaf;

    function setUp() public {
        v = new WotsVerifier();
        string memory json = vm.readFile("../../kat/proof-vectors.json");
        // vector #3: leaf 511 (both left and right children on the auth path)
        digest = vm.parseJsonBytes32(json, ".vectors[2].digest");
        root = vm.parseJsonBytes32(json, ".vectors[2].root");
        leaf = uint32(vm.parseJsonUint(json, ".vectors[2].leaf"));
        sig = vm.parseJsonBytes(json, ".vectors[2].sig");
        assertTrue(v.verify(digest, root, leaf, sig));
    }

    function testFuzz_singleBitFlip_inSig_false(uint256 bit) public view {
        bit = bound(bit, 0, 2500 * 8 - 1);
        bytes memory s = sig;
        s[bit / 8] = s[bit / 8] ^ bytes1(uint8(1 << (bit % 8)));
        assertFalse(v.verify(digest, root, leaf, s));
        assertFalse(v.verify(digest, abi.encode(root, leaf), s));
    }

    function testFuzz_singleBitFlip_inDigestOrRoot_false(uint8 bit, bool inRoot) public view {
        bytes32 mask = bytes32(uint256(1) << bit);
        if (inRoot) assertFalse(v.verify(digest, root ^ mask, leaf, sig));
        else assertFalse(v.verify(digest ^ mask, root, leaf, sig));
    }

    function testFuzz_wrongLength_false(uint256 len, bytes32 fill) public view {
        len = bound(len, 0, 6000);
        vm.assume(len != 2500);
        bytes memory s = new bytes(len);
        for (uint256 i; i < len; ++i) {
            s[i] = i < 2500 ? sig[i] : fill[i % 32];
        }
        assertFalse(v.verify(digest, root, leaf, s));
        assertFalse(v.verify(digest, abi.encode(root, leaf), s));
    }

    function testFuzz_leafOutOfRange_false(uint32 badLeaf) public view {
        badLeaf = uint32(bound(badLeaf, 1024, type(uint32).max));
        assertFalse(v.verify(digest, root, badLeaf, sig));
        // even with the header patched to the out-of-range leaf
        bytes memory s = sig;
        s[0] = bytes1(uint8(badLeaf >> 24));
        s[1] = bytes1(uint8(badLeaf >> 16));
        s[2] = bytes1(uint8(badLeaf >> 8));
        s[3] = bytes1(uint8(badLeaf));
        assertFalse(v.verify(digest, root, badLeaf, s));
    }

    function testFuzz_keyedLeafWordOutOfRange_false(uint256 leafWord) public view {
        leafWord = bound(leafWord, 1024, type(uint256).max);
        assertFalse(v.verify(digest, abi.encode(root, leafWord), sig));
    }

    function testFuzz_keyedBadKeyLength_false(uint8 len) public view {
        vm.assume(len != 64);
        bytes memory key = new bytes(len);
        assertFalse(v.verify(digest, key, sig));
    }

    function testFuzz_otherLeafSameSig_false(uint32 other) public view {
        other = uint32(bound(other, 0, 1023));
        vm.assume(other != leaf);
        assertFalse(v.verify(digest, root, other, sig));
    }

    function testFuzz_randomSig_false(bytes32 seed) public view {
        bytes memory s = new bytes(2500);
        for (uint256 i; i < 2500; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            for (uint256 j; j < 32 && i + j < 2500; ++j) {
                s[i + j] = w[j];
            }
        }
        s[0] = 0;
        s[1] = 0;
        s[2] = bytes1(uint8(leaf >> 8));
        s[3] = bytes1(uint8(leaf));
        assertFalse(v.verify(digest, root, leaf, s));
    }
}

/// Random digests and leaves signed by the TypeScript signer (vm.ffi) must verify on chain.
/// Each run spawns `node` (~0.25 s with a cached tree), so this runs fewer cases than the pure fuzzers.
contract WotsFfiFuzzTest is PqTestBase {
    WotsVerifier v;
    address constant CTX = address(0xC0FFEE);

    function setUp() public {
        _requireFfi();
        v = new WotsVerifier();
    }

    /// forge-config: ffi.fuzz.runs = 256
    function testFuzz_ffiSignedRandomDigest_true(bytes32 d, uint32 l, bool masterB) public {
        l = uint32(bound(l, 0, 1023));
        (bytes32 r, bytes memory s) = _wots(masterB ? MASTER_B : MASTER_A, CTX, 0, l, d);
        assertEq(s.length, 2500);
        assertTrue(v.verify(d, r, l, s));
        assertTrue(v.verify(d, abi.encode(r, l), s));
        assertFalse(v.verify(d ^ bytes32(uint256(1)), r, l, s));
    }
}
