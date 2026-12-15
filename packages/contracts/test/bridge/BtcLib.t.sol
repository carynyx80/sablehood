// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BtcLib} from "../../src/bridge/BtcLib.sol";
import {BtcLibHarness, BtcTestBase} from "./BtcTestBase.sol";

/// @notice BtcLib against kat/btc.json (real mainnet data + Bitcoin Core vectors) and fuzzing.
contract BtcLibTest is BtcTestBase {
    BtcLibHarness internal lib;

    function setUp() public {
        lib = new BtcLibHarness();
    }

    // ------------------------------------------------------------------ hashing + headers

    function test_kat_hash256() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.hash256");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory input = jb(k, p(".hash256", i, ".input"));
            assertEq(lib.hash256(input), jb32(k, p(".hash256", i, ".output")));
            assertEq(sha256(input), jb32(k, p(".hash256", i, ".sha256")));
        }
    }

    function test_kat_headers() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.headers");
        assertGe(n, 8);
        for (uint256 i = 0; i < n; ++i) {
            bytes memory raw = jb(k, p(".headers", i, ".raw"));
            bytes32 hash = lib.hash256(raw);
            assertEq(hash, jb32(k, p(".headers", i, ".hash")));
            (bytes32 prev, bytes32 root, uint32 ts, uint32 bits) = lib.header(raw);
            assertEq(prev, jb32(k, p(".headers", i, ".prevHash")));
            assertEq(root, jb32(k, p(".headers", i, ".merkleRoot")));
            assertEq(ts, ju(k, p(".headers", i, ".timestamp")));
            assertEq(bits, ju(k, p(".headers", i, ".bits")));
            uint256 target = lib.targetFromBits(bits, BtcLib.MAINNET_POW_LIMIT);
            assertEq(target, ju(k, p(".headers", i, ".target")));
            assertLe(BtcLib.hashToUint(hash), target, "real header meets its target");
            assertEq(lib.work(bits), ju(k, p(".headers", i, ".work")));
        }
    }

    function test_reverse256_roundtrip(uint256 v) public pure {
        assertEq(BtcLib.reverse256(BtcLib.reverse256(v)), v);
        assertEq(BtcLib.reverse256(1), uint256(1) << 248);
    }

    // ------------------------------------------------------------------ compact targets

    function test_kat_compact_real_roundtrip() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.compactValid");
        for (uint256 i = 0; i < n; ++i) {
            uint32 bits = uint32(ju(k, p(".compact.valid", i, ".bits")));
            uint256 target = ju(k, p(".compact.valid", i, ".target"));
            assertEq(lib.targetFromBits(bits, BtcLib.MAINNET_POW_LIMIT), target);
            assertEq(lib.encodeCompact(target), bits);
        }
    }

    function test_kat_compact_bitcoin_core_vectors() public {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.compactCore");
        for (uint256 i = 0; i < n; ++i) {
            uint32 bits = uint32(ju(k, p(".compact.core", i, ".bits")));
            (uint256 t, bool neg, bool ovf) = lib.decodeCompact(bits);
            assertEq(neg, jbool(k, p(".compact.core", i, ".negative")));
            assertEq(ovf, jbool(k, p(".compact.core", i, ".overflow")));
            if (!ovf) assertEq(t, ju(k, p(".compact.core", i, ".target")));
            bool accepted = jbool(k, p(".compact.core", i, ".acceptedAsTarget"));
            if (!accepted) {
                vm.expectRevert();
            }
            lib.targetFromBits(bits, BtcLib.MAINNET_POW_LIMIT);
        }
    }

    function test_kat_compact_invalid_rejected() public {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.compactInvalid");
        for (uint256 i = 0; i < n; ++i) {
            uint32 bits = uint32(ju(k, p(".compact.invalid", i, ".bits")));
            vm.expectRevert();
            lib.targetFromBits(bits, BtcLib.MAINNET_POW_LIMIT);
        }
    }

    function test_compact_specific_errors() public {
        vm.expectRevert(BtcLib.BitsNegative.selector);
        lib.targetFromBits(0x1d80ffff, BtcLib.MAINNET_POW_LIMIT);
        vm.expectRevert(BtcLib.BitsOverflow.selector);
        lib.targetFromBits(0xff123456, BtcLib.MAINNET_POW_LIMIT);
        vm.expectRevert(BtcLib.BitsZero.selector);
        lib.targetFromBits(0x1d000000, BtcLib.MAINNET_POW_LIMIT);
        vm.expectRevert(BtcLib.TargetAboveLimit.selector);
        lib.targetFromBits(0x1d01ffff, BtcLib.MAINNET_POW_LIMIT);
    }

    function test_kat_compact_encode() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.compactEncode");
        for (uint256 i = 0; i < n; ++i) {
            assertEq(
                lib.encodeCompact(ju(k, p(".compact.encode", i, ".target"))), ju(k, p(".compact.encode", i, ".bits"))
            );
        }
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_compact_roundtrip(uint32 bits) public view {
        (uint256 t, bool neg, bool ovf) = lib.decodeCompact(bits);
        vm.assume(!neg && !ovf && t != 0);
        // re-encoding then decoding is the identity on the decoded value
        (uint256 t2,,) = lib.decodeCompact(lib.encodeCompact(t));
        assertEq(t2, t);
    }

    // ------------------------------------------------------------------ retarget, work

    function test_kat_retargets() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.retargets");
        uint256 real;
        bool sawLower;
        bool sawCap;
        for (uint256 i = 0; i < n; ++i) {
            uint32 prevBits = uint32(ju(k, p(".retargets", i, ".prevBits")));
            uint256 first = ju(k, p(".retargets", i, ".firstTime"));
            uint256 last = ju(k, p(".retargets", i, ".lastTime"));
            uint32 got = lib.retarget(prevBits, first, last, BtcLib.MAINNET_POW_LIMIT);
            assertEq(got, ju(k, p(".retargets", i, ".expectedBits")));
            if (jbool(k, p(".retargets", i, ".real"))) ++real;
            if (keccak256(bytes(js(k, p(".retargets", i, ".clamp")))) == keccak256("lower")) sawLower = true;
            if (jbool(k, p(".retargets", i, ".cappedAtPowLimit"))) sawCap = true;
            if (jbool(k, p(".retargets", i, ".headersPresent"))) {
                bytes memory f = jb(k, p(".retargets", i, ".firstHeader"));
                bytes memory l = jb(k, p(".retargets", i, ".lastHeader"));
                bytes memory nx = jb(k, p(".retargets", i, ".nextHeader"));
                assertEq(BtcLib.headerPrevHash(nx), lib.hash256(l));
                assertEq(
                    lib.retarget(
                        BtcLib.headerBits(l),
                        BtcLib.headerTimestamp(f),
                        BtcLib.headerTimestamp(l),
                        BtcLib.MAINNET_POW_LIMIT
                    ),
                    BtcLib.headerBits(nx)
                );
            }
        }
        assertGe(real, 5);
        assertTrue(sawLower && sawCap);
    }

    function test_retarget_negative_timespan_clamps_low() public view {
        // timestamps only need to exceed MTP, so last < first is possible: Core clamps to timespan/4
        assertEq(lib.retarget(0x1c05a3f4, 1279297671, 1279008237, BtcLib.MAINNET_POW_LIMIT), 0x1c0168fd);
    }

    function test_kat_chainwork() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.chainwork");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory h = jb(k, p(".chainwork", i, ".header"));
            assertEq(lib.work(BtcLib.headerBits(h)), ju(k, p(".chainwork", i, ".work")));
        }
        assertEq(lib.work(0x1d00ffff), 0x100010001);
        assertEq(lib.work(0x1d80ffff), 0); // negative
        assertEq(lib.work(0), 0);
    }

    // ------------------------------------------------------------------ merkle

    function test_kat_merkle_real_blocks() public view {
        string memory k = katJson();
        uint256 blocks = ju(k, ".counts.merkleBlocks");
        assertGe(blocks, 6);
        bool sawSingle;
        bool sawDup;
        for (uint256 b = 0; b < blocks; ++b) {
            bytes32 root = jb32(k, p(".merkle", b, ".merkleRoot"));
            bytes memory header = jb(k, p(".merkle", b, ".header"));
            assertEq(BtcLib.headerMerkleRoot(header), root);
            uint256 txCount = ju(k, p(".merkle", b, ".txCount"));
            if (txCount == 1) sawSingle = true;
            uint256 cases = _countCases(k, b);
            for (uint256 c = 0; c < cases; ++c) {
                bytes32 txid = jb32(k, p2(".merkle", b, ".cases", c, ".txid"));
                uint256 idx = ju(k, p2(".merkle", b, ".cases", c, ".txIndex"));
                bytes32[] memory proof = _proof(k, b, c, txCount);
                assertTrue(lib.verifyMerkle(txid, proof, idx, root));
                if (jbool(k, p2(".merkle", b, ".cases", c, ".lastDuplicated"))) {
                    sawDup = true;
                } else if (proof.length > 0) {
                    assertFalse(lib.verifyMerkle(txid, proof, idx ^ 1, root), "wrong index");
                }
            }
        }
        assertTrue(sawSingle && sawDup);
    }

    function _countCases(string memory k, uint256 b) internal view returns (uint256 n) {
        // cases are small arrays: probe until the index is missing
        while (vm.keyExistsJson(k, p2(".merkle", b, ".cases", n, ".txid"))) {
            ++n;
        }
    }

    function _proof(string memory k, uint256 b, uint256 c, uint256 txCount) internal pure returns (bytes32[] memory) {
        if (txCount == 1) return new bytes32[](0);
        return vm.parseJsonBytes32Array(k, p2(".merkle", b, ".cases", c, ".proof"));
    }

    function test_merkle_builder_matches_small_real_blocks() public view {
        string memory k = katJson();
        uint256 blocks = ju(k, ".counts.merkleBlocks");
        for (uint256 b = 0; b < blocks; ++b) {
            uint256 txCount = ju(k, p(".merkle", b, ".txCount"));
            if (txCount > 8) continue;
            bytes32[] memory ids = new bytes32[](txCount);
            for (uint256 c = 0; c < txCount; ++c) {
                ids[c] = jb32(k, p2(".merkle", b, ".cases", c, ".txid"));
            }
            assertEq(merkleRoot(ids), jb32(k, p(".merkle", b, ".merkleRoot")));
            for (uint256 c = 0; c < txCount; ++c) {
                bytes32[] memory want = _proof(k, b, c, txCount);
                bytes32[] memory got = merkleProof(ids, c);
                assertEq(got.length, want.length);
                for (uint256 k = 0; k < got.length; ++k) {
                    assertEq(got[k], want[k]);
                }
            }
        }
    }

    function test_kat_merkle_negative() public {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.negativeMerkle");
        for (uint256 i = 0; i < n; ++i) {
            bytes32[] memory proof = vm.parseJsonBytes32Array(k, p(".negative.merkle", i, ".proof"));
            bytes32 txid = jb32(k, p(".negative.merkle", i, ".txid"));
            uint256 idx = ju(k, p(".negative.merkle", i, ".txIndex"));
            bytes32 root = jb32(k, p(".negative.merkle", i, ".merkleRoot"));
            if (proof.length > BtcLib.MAX_MERKLE_DEPTH) {
                vm.expectRevert(BtcLib.MerkleProofTooLong.selector);
                lib.verifyMerkle(txid, proof, idx, root);
            } else {
                assertFalse(lib.verifyMerkle(txid, proof, idx, root));
            }
        }
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_merkle_mutation_rejected(uint256 which, uint8 bit, uint256 leafSeed) public view {
        uint256 n = 13;
        bytes32[] memory ids = new bytes32[](n);
        for (uint256 i = 0; i < n; ++i) {
            ids[i] = keccak256(abi.encode(leafSeed, i));
        }
        bytes32 root = merkleRoot(ids);
        uint256 idx = which % n;
        bytes32[] memory proof = merkleProof(ids, idx);
        assertTrue(lib.verifyMerkle(ids[idx], proof, idx, root));
        uint256 kk = (which >> 8) % proof.length;
        proof[kk] = bytes32(uint256(proof[kk]) ^ (uint256(1) << bit));
        assertFalse(lib.verifyMerkle(ids[idx], proof, idx, root));
    }

    // ------------------------------------------------------------------ transactions

    function test_kat_transactions() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.txs");
        assertGe(n, 10);
        for (uint256 i = 0; i < n; ++i) {
            bytes memory raw = jb(k, p(".txs", i, ".raw"));
            assertEq(lib.hash256(raw), jb32(k, p(".txs", i, ".txid")));
            BtcLib.TxOutput[] memory outs = lib.parseTx(raw);
            assertEq(outs.length, ju(k, p(".txs", i, ".outputCount")));
            for (uint256 o = 0; o < outs.length; ++o) {
                assertEq(outs[o].value, ju(k, p2(".txs", i, ".outputs", o, ".value")));
                bytes memory script = slice(raw, outs[o].scriptOffset, outs[o].scriptOffset + outs[o].scriptLength);
                assertEq(script, jb(k, p2(".txs", i, ".outputs", o, ".script")));
                bytes32 ty = keccak256(bytes(js(k, p2(".txs", i, ".outputs", o, ".type"))));
                bool withdrawable = ty == keccak256("p2wpkh") || ty == keccak256("p2wsh") || ty == keccak256("p2tr")
                    || ty == keccak256("p2pkh") || ty == keccak256("p2sh");
                assertEq(lib.isWithdrawalScript(script), withdrawable);
            }
        }
    }

    function test_kat_transactions_negative() public {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.negativeTxs");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory raw = jb(k, p(".negative.txs", i, ".raw"));
            vm.expectRevert();
            lib.parseTx(raw);
        }
    }

    function test_kat_transaction_inputs() public view {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.txs");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory raw = jb(k, p(".txs", i, ".raw"));
            BtcLib.TxInput[] memory ins = lib.parseInputs(raw);
            assertEq(ins.length, ju(k, p(".txs", i, ".inputCount")));
            if (ins.length < 0xfd) {
                // first outpoint sits right after version (4) and the 1-byte input count
                assertEq(ins[0].prevTxid, bytes32(slice(raw, 5, 37)));
                uint32 le = uint32(uint8(raw[37])) | (uint32(uint8(raw[38])) << 8) | (uint32(uint8(raw[39])) << 16)
                    | (uint32(uint8(raw[40])) << 24);
                assertEq(ins[0].prevVout, le);
            }
        }
    }

    function test_parse_inputs_synthetic() public view {
        uint32[] memory vs = new uint32[](3);
        vs[0] = 0;
        vs[1] = 7;
        vs[2] = 0xfffffffe;
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = p2wpkh(bytes20(uint160(1)));
        v[0] = 1;
        bytes32 prev = keccak256("prev");
        BtcLib.TxInput[] memory ins = lib.parseInputs(spendTx(5, prev, vs, s, v));
        assertEq(ins.length, 3);
        for (uint256 i = 0; i < 3; ++i) {
            assertEq(ins[i].prevTxid, prev);
            assertEq(ins[i].prevVout, vs[i]);
        }
    }

    function test_parse_inputs_errors() public {
        vm.expectRevert(BtcLib.TxSegwitMarker.selector);
        lib.parseInputs(hex"020000000001aabbccdd");
        vm.expectRevert(BtcLib.TxTruncated.selector);
        lib.parseInputs(hex"0200");
        bytes memory ok = oneOutputTx(1, p2wsh(bytes32(uint256(7))), 50_000);
        vm.expectRevert(BtcLib.TxTruncated.selector);
        lib.parseInputs(slice(ok, 0, 44));
    }

    function test_tx_specific_errors() public {
        bytes memory t64 = new bytes(64);
        vm.expectRevert(BtcLib.Tx64Bytes.selector);
        lib.parseTx(t64);
        vm.expectRevert(BtcLib.TxSegwitMarker.selector);
        lib.parseTx(hex"020000000001aabbccdd");
        vm.expectRevert(BtcLib.TxTruncated.selector);
        lib.parseTx(hex"0200");
        bytes memory ok = oneOutputTx(1, p2wsh(bytes32(uint256(7))), 50_000);
        lib.parseTx(ok);
        vm.expectRevert(BtcLib.TxTrailingBytes.selector);
        lib.parseTx(abi.encodePacked(ok, uint8(0)));
        vm.expectRevert(BtcLib.TxTruncated.selector);
        lib.parseTx(slice(ok, 0, ok.length - 1));
        bytes[] memory none = new bytes[](0);
        vm.expectRevert(BtcLib.TxNoOutputs.selector);
        lib.parseTx(buildTx(1, 1, none, new uint64[](0)));
    }

    function test_kat_varints() public {
        string memory k = katJson();
        uint256 n = ju(k, ".counts.varints");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory enc = jb(k, p(".varints", i, ".hex"));
            if (jbool(k, p(".varints", i, ".valid"))) {
                (uint256 v, uint256 next) = lib.readVarint(enc);
                assertEq(v, ju(k, p(".varints", i, ".value")));
                assertEq(next, ju(k, p(".varints", i, ".size")));
            } else {
                vm.expectRevert();
                lib.readVarint(enc);
            }
        }
    }

    function test_varint_specific_errors() public {
        vm.expectRevert(BtcLib.TxNonCanonicalVarint.selector);
        lib.readVarint(hex"fdfc00");
        vm.expectRevert(BtcLib.TxVarintTooLarge.selector);
        lib.readVarint(hex"fe01000002");
        vm.expectRevert(BtcLib.TxTruncated.selector);
        lib.readVarint(hex"fe0000");
    }

    function test_tx_varint_edges_in_real_data() public view {
        string memory k = katJson();
        // block413567 tx 556 has 274 inputs (0xfd count); block702861 tx 1133 has 272 outputs
        uint256 n = ju(k, ".counts.txs");
        bool sawFdIn;
        bool sawFdOut;
        for (uint256 i = 0; i < n; ++i) {
            if (ju(k, p(".txs", i, ".inputCount")) >= 0xfd) sawFdIn = true;
            if (ju(k, p(".txs", i, ".outputCount")) >= 0xfd) sawFdOut = true;
        }
        assertTrue(sawFdIn && sawFdOut);
    }

    function test_tx_many_inputs_outputs_synthetic() public view {
        bytes[] memory s = new bytes[](300);
        uint64[] memory v = new uint64[](300);
        for (uint256 i = 0; i < 300; ++i) {
            s[i] = p2wpkh(bytes20(uint160(i + 1)));
            v[i] = uint64(1000 + i);
        }
        bytes memory raw = buildTx(9, 260, s, v);
        BtcLib.TxOutput[] memory outs = lib.parseTx(raw);
        assertEq(outs.length, 300);
        assertEq(outs[299].value, 1299);
    }

    /// @dev Random bytes never loop unboundedly: parsing either succeeds or reverts with a BtcLib error.
    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_parseTx_random_bytes_bounded(bytes calldata data) public view {
        uint256 g = gasleft();
        try lib.parseTx(data) returns (BtcLib.TxOutput[] memory outs) {
            assertGt(outs.length, 0);
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            assertTrue(
                sel == BtcLib.TxTruncated.selector || sel == BtcLib.TxNonCanonicalVarint.selector
                    || sel == BtcLib.TxVarintTooLarge.selector || sel == BtcLib.TxSegwitMarker.selector
                    || sel == BtcLib.TxNoOutputs.selector || sel == BtcLib.TxTrailingBytes.selector
                    || sel == BtcLib.Tx64Bytes.selector,
                "unexpected revert"
            );
        }
        assertLt(g - gasleft(), 5_000_000);
    }

    /// @dev Large declared counts with little data revert immediately (no gas-burning loop).
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_parseTx_huge_counts(uint32 nIn, bytes calldata tail) public view {
        vm.assume(nIn >= 0x10000 && nIn <= 0x02000000);
        bytes memory raw = abi.encodePacked(le32(2), uint8(0xfe), le32(nIn), tail);
        uint256 g = gasleft();
        try lib.parseTx(raw) {
            revert("must not parse");
        } catch {}
        assertLt(g - gasleft(), 200_000);
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_real_tx_mutation(uint256 pos, uint8 xor) public view {
        string memory k = katJson();
        vm.assume(xor != 0);
        bytes memory raw = jb(k, ".txs[1].raw");
        bytes32 txid = lib.hash256(raw);
        pos = pos % raw.length;
        raw[pos] = bytes1(uint8(raw[pos]) ^ xor);
        // any mutation changes the txid, so a Merkle proof for the original can never verify
        assertTrue(lib.hash256(raw) != txid);
        try lib.parseTx(raw) {} catch {}
    }
}
