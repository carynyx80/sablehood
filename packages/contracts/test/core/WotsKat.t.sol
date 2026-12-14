// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {WotsVerifierHarness} from "./utils/WotsVerifierHarness.sol";

/// Cross-language lock (Q8 / Q10): kat/wots.json and kat/proof-vectors.json against the Solidity verifier.
/// The files are large (2.2 MB), so each test reads the file once and decodes a whole array with one
/// `vm.parseJson` call (struct fields in alphabetical order, as forge encodes JSON objects).
contract WotsKatTest is Test {
    string constant WOTS = "../../kat/wots.json";
    string constant PROOFS = "../../kat/proof-vectors.json";

    struct Sanity {
        uint256 checksum;
        bytes32 digest;
        uint256[] digits;
        string name;
    }

    struct LeafPk {
        uint256 leaf;
        bytes32 pkLeaf;
    }

    struct Tree {
        uint256 chainId;
        bytes ctx;
        uint256 epoch;
        LeafPk[] leaves;
        bytes32 master;
        uint256 masterIndex;
        bytes32 merkleRoot;
        bytes32 nodesKeccak;
        bytes32 pubSeed;
        bytes32 root;
        bytes32 skSeed;
        uint256 tree;
        address vault;
    }

    struct Sig {
        uint256 chainId;
        bytes32 digest;
        string digestName;
        uint256[] digits;
        uint256 epoch;
        uint256 leaf;
        uint256 masterIndex;
        bytes32 root;
        bytes sig;
        uint256 tree;
    }

    struct Corrupted {
        string corruption;
        bytes32 digest;
        bool expected;
        uint256 leaf;
        bytes32 root;
        bytes sig;
        uint256 tree;
    }

    struct Proof {
        string corruption;
        bytes32 digest;
        bool expected;
        uint256 leaf;
        uint256 no;
        bytes32 root;
        bytes sig;
    }

    WotsVerifierHarness v;

    function setUp() public {
        v = new WotsVerifierHarness();
    }

    function test_kat_params() public view {
        string memory json = vm.readFile(WOTS);
        assertEq(v.SIG_BYTES(), vm.parseJsonUint(json, ".params.sigBytes"));
        assertEq(v.LEAVES(), vm.parseJsonUint(json, ".params.leaves"));
        assertEq(v.SIG_BYTES(), 2500);
        assertEq(v.LEAVES(), 1024);
    }

    /// Q5.5 mandatory sanity vectors, from the KAT file and spelled out literally.
    function test_kat_sanityVectors() public view {
        Sanity[] memory s = abi.decode(vm.parseJson(vm.readFile(WOTS), ".sanity"), (Sanity[]));
        assertEq(s.length, 3);
        for (uint256 i; i < s.length; ++i) {
            assertEq(v.checksum(s[i].digest), s[i].checksum);
            uint256[67] memory got = v.digits(s[i].digest);
            assertEq(s[i].digits.length, 67);
            for (uint256 j; j < 67; ++j) {
                assertEq(got[j], s[i].digits[j]);
            }
        }

        uint256[67] memory z = v.digits(bytes32(0));
        assertEq(v.checksum(bytes32(0)), 960);
        assertEq(z[63], 0);
        assertEq(z[64], 3);
        assertEq(z[65], 12);
        assertEq(z[66], 0);
        uint256[67] memory f = v.digits(bytes32(type(uint256).max));
        assertEq(v.checksum(bytes32(type(uint256).max)), 0);
        assertEq(f[0], 15);
        assertEq(f[63], 15);
        assertEq(f[64] + f[65] + f[66], 0);
        bytes32 pat = 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef;
        uint256[67] memory p = v.digits(pat);
        for (uint256 j; j < 64; ++j) {
            assertEq(p[j], j % 16);
        }
        assertEq(v.checksum(pat), 480);
        assertEq(p[64], 1);
        assertEq(p[65], 14);
        assertEq(p[66], 0);
    }

    /// Every valid signature verifies (both interfaces); digits, pubSeed, pkLeaf, merkleRoot and root match.
    function test_kat_signatures() public view {
        string memory json = vm.readFile(WOTS);
        Tree[] memory trees = abi.decode(vm.parseJson(json, ".trees"), (Tree[]));
        Sig[] memory sigs = abi.decode(vm.parseJson(json, ".signatures"), (Sig[]));
        assertEq(trees.length, 12);
        assertEq(sigs.length, 288);
        for (uint256 i; i < sigs.length; ++i) {
            _checkSig(trees[sigs[i].tree], sigs[i]);
        }
        console2.log("valid KAT signatures verified:", sigs.length);
    }

    function _checkSig(Tree memory t, Sig memory s) internal view {
        uint32 leaf = uint32(s.leaf);
        assertEq(t.tree, s.tree);
        assertEq(t.root, s.root, "tree root");
        assertTrue(v.verify(s.digest, s.root, leaf, s.sig), "valid KAT signature rejected");
        assertTrue(v.verify(s.digest, abi.encode(s.root, leaf), s.sig), "valid KAT signature rejected (keyed)");
        assertEq(v.sigLeaf(s.sig), leaf);

        uint256[67] memory got = v.digits(s.digest);
        assertEq(s.digits.length, 67);
        for (uint256 j; j < 67; ++j) {
            assertEq(got[j], s.digits[j], "digit");
        }

        (bytes32 pubSeed, bytes32 pk, bytes32 merkleRoot, bytes32 r) = v.intermediates(s.digest, leaf, s.sig);
        assertEq(r, s.root, "root");
        assertEq(pubSeed, t.pubSeed, "pubSeed");
        assertEq(merkleRoot, t.merkleRoot, "merkleRoot");
        bool found;
        for (uint256 j; j < t.leaves.length; ++j) {
            if (t.leaves[j].leaf == s.leaf) {
                assertEq(pk, t.leaves[j].pkLeaf, "pkLeaf");
                found = true;
            }
        }
        assertTrue(found, "leaf listed in tree");
    }

    function test_kat_corrupted() public view {
        Corrupted[] memory c = abi.decode(vm.parseJson(vm.readFile(WOTS), ".corrupted"), (Corrupted[]));
        assertEq(c.length, 120);
        for (uint256 i; i < c.length; ++i) {
            assertFalse(c[i].expected);
            uint32 leaf = uint32(c[i].leaf);
            assertFalse(v.verify(c[i].digest, c[i].root, leaf, c[i].sig), c[i].corruption);
            assertFalse(v.verify(c[i].digest, abi.encode(c[i].root, leaf), c[i].sig), c[i].corruption);
        }
    }

    function test_kat_proofVectors() public view {
        Proof[] memory p = abi.decode(vm.parseJson(vm.readFile(PROOFS), ".vectors"), (Proof[]));
        assertEq(p.length, 28);
        uint256 valid;
        for (uint256 i; i < p.length; ++i) {
            assertEq(p[i].no, i + 1);
            bool got = v.verify(p[i].digest, p[i].root, uint32(p[i].leaf), p[i].sig);
            assertEq(got, p[i].expected, p[i].corruption);
            if (got) ++valid;
        }
        assertEq(valid, 14);
    }
}
