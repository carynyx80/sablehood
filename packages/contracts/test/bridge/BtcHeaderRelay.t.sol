// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BtcLib} from "../../src/bridge/BtcLib.sol";
import {BtcHeaderRelay, BtcHeaderRelayMainnet} from "../../src/bridge/BtcHeaderRelay.sol";
import {BtcTestBase} from "./BtcTestBase.sol";

contract BtcHeaderRelayTest is BtcTestBase {
    // ------------------------------------------------------------------ mainnet data (kat/btc.json)

    function _priorTimestamps(string memory k, string memory chain) internal pure returns (uint32[] memory out) {
        uint256[] memory raw = vm.parseJsonUintArray(k, string.concat(".chains.", chain, ".checkpoint.priorTimestamps"));
        out = new uint32[](raw.length);
        for (uint256 i = 0; i < raw.length; ++i) {
            out[i] = uint32(raw[i]);
        }
    }

    function _mainnetRelay(string memory k, string memory chain) internal returns (BtcHeaderRelayMainnet r) {
        string memory c = string.concat(".chains.", chain, ".checkpoint");
        r = new BtcHeaderRelayMainnet(
            jb(k, string.concat(c, ".header")),
            ju(k, string.concat(c, ".height")),
            ju(k, string.concat(c, ".chainwork")),
            _priorTimestamps(k, chain)
        );
    }

    function _submitInBatches(BtcHeaderRelay r, bytes memory all, uint256 batch) internal {
        uint256 n = all.length / 80;
        for (uint256 i = 0; i < n; i += batch) {
            uint256 end = i + batch > n ? n : i + batch;
            r.submitHeaders(slice(all, i * 80, end * 80));
        }
    }

    /// @notice Real mainnet headers 2017..4041 on a checkpoint at 2016, across the 4032 retarget.
    function test_mainnet_early_chain_across_retarget() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        assertFalse(r.SIGNET_MODE());
        assertEq(r.POW_LIMIT(), BtcLib.MAINNET_POW_LIMIT);
        assertEq(r.CHECKPOINT_HASH(), jb32(k, ".chains.early.checkpoint.hash"));
        bytes memory all = jb(k, ".chains.early.afterCheckpoint.headers");
        _submitInBatches(r, all, 150);
        assertEq(r.bestHeight(), ju(k, ".chains.early.afterCheckpoint.tipHeight"));
        assertEq(r.bestTip(), jb32(k, ".chains.early.afterCheckpoint.tipHash"));
        assertEq(r.bestChainwork(), ju(k, ".chains.early.afterCheckpoint.tipChainwork"));
        // header 4032 (a retarget boundary) is on the best chain; its chainwork equals bitcoinj's checkpoint
        bytes32 h4032 = BtcLib.hash256(slice(all, (4032 - 2017) * 80, (4033 - 2017) * 80));
        assertEq(r.blockHashAt(4032), h4032);
        BtcHeaderRelay.HeaderInfo memory info = r.getHeader(h4032);
        assertEq(info.height, 4032);
        assertEq(info.epochStart, info.timestamp);
        assertEq(uint256(info.chainwork), ju(k, ".chainwork[1].chainwork"));
        assertEq(ju(k, ".chainwork[1].height"), 4032);
        assertEq(r.confirmations(h4032), 4041 - 4032 + 1);
        assertEq(r.confirmations(r.CHECKPOINT_HASH()), 4041 - 2016 + 1);
        // re-submitting known headers is a no-op
        r.submitHeaders(slice(all, 0, 800));
        assertEq(r.bestHeight(), 4041);
    }

    function test_mainnet_late_chain() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "late");
        r.submitHeaders(jb(k, ".chains.late.afterCheckpoint.headers"));
        assertEq(r.bestTip(), jb32(k, ".chains.late.afterCheckpoint.tipHash"));
        assertEq(r.bestChainwork(), ju(k, ".chains.late.afterCheckpoint.tipChainwork"));
    }

    function test_wrong_bits_at_retarget_boundary() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        bytes memory all = jb(k, ".chains.early.afterCheckpoint.headers");
        _submitInBatches(r, slice(all, 0, (4031 - 2016) * 80), 200);
        assertEq(r.bestHeight(), 4031);
        bytes memory h = slice(all, (4032 - 2017) * 80, (4033 - 2017) * 80);
        // same header with a harder (but well-formed) nBits: rejected before any PoW check
        bytes memory bad = abi.encodePacked(slice(h, 0, 72), le32(0x1d00d86a), slice(h, 76, 80));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.WrongBits.selector, 4032, 0x1d00d86a, 0x1d00ffff));
        r.submitHeaders(bad);
        r.submitHeaders(h);
        assertEq(r.bestHeight(), 4032);
    }

    function test_kat_negative_headers() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        uint256 n = ju(k, ".counts.negativeHeaders");
        for (uint256 i = 0; i < n; ++i) {
            bytes memory raw = jb(k, p(".negative.headers", i, ".raw"));
            vm.expectRevert();
            r.submitHeaders(raw);
        }
        assertEq(r.bestHeight(), 2016);
    }

    function test_specific_header_errors() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        bytes memory all = jb(k, ".chains.early.afterCheckpoint.headers");
        bytes memory h = slice(all, 0, 80);
        bytes memory nonceFlip = abi.encodePacked(slice(h, 0, 76), bytes1(uint8(h[76]) ^ 1), slice(h, 77, 80));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.InsufficientWork.selector, BtcLib.hash256(nonceFlip)));
        r.submitHeaders(nonceFlip);
        bytes memory prevFlip = abi.encodePacked(slice(h, 0, 4), bytes1(uint8(h[4]) ^ 1), slice(h, 5, 80));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.UnknownParent.selector, bytes32(slice(prevFlip, 4, 36))));
        r.submitHeaders(prevFlip);
        bytes memory easier = abi.encodePacked(slice(h, 0, 72), le32(0x1d01ffff), slice(h, 76, 80));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.WrongBits.selector, 2017, 0x1d01ffff, 0x1d00ffff));
        r.submitHeaders(easier);
        vm.expectRevert(BtcHeaderRelay.BadHeadersLength.selector);
        r.submitHeaders(slice(h, 0, 79));
        vm.expectRevert(BtcHeaderRelay.BadHeadersLength.selector);
        r.submitHeaders("");
        // broken link inside a batch: header 2018 followed by header 2018 again
        bytes memory h2 = slice(all, 80, 160);
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.BrokenLink.selector, 2));
        r.submitHeaders(abi.encodePacked(h, h2, h2));
    }

    /// @notice The mainnet bytecode path cannot run in signet mode, and rejects regtest-difficulty headers.
    function test_signet_mode_hard_off_in_mainnet_relay() public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        assertFalse(r.SIGNET_MODE());
        assertEq(r.POW_LIMIT(), (uint256(1) << 224) - 1);
        // BtcHeaderRelayMainnet's constructor takes exactly four arguments: no flag can be passed
        bytes memory code = type(BtcHeaderRelayMainnet).creationCode;
        assertGt(code.length, 0);
        (bytes memory h,) = mineHeader(r.bestTip(), keccak256("x"), uint32(block.timestamp), REGTEST_BITS);
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.WrongBits.selector, 2017, REGTEST_BITS, 0x1d00ffff));
        r.submitHeaders(h);
        // the generic relay deployed with signetMode=false behaves identically
        BtcHeaderRelay g = new BtcHeaderRelay(
            jb(k, ".chains.early.checkpoint.header"),
            2016,
            ju(k, ".chains.early.checkpoint.chainwork"),
            _priorTimestamps(k, "early"),
            false
        );
        assertFalse(g.SIGNET_MODE());
        vm.expectRevert();
        g.submitHeaders(h);
    }

    function test_constructor_validation() public {
        string memory k = katJson();
        bytes memory h = jb(k, ".chains.early.checkpoint.header");
        uint256 cw = ju(k, ".chains.early.checkpoint.chainwork");
        uint32[] memory prior = _priorTimestamps(k, "early");
        vm.expectRevert(BtcHeaderRelay.BadCheckpoint.selector);
        new BtcHeaderRelayMainnet(h, 2017, cw, prior); // not a retarget boundary
        vm.expectRevert(BtcHeaderRelay.BadCheckpoint.selector);
        new BtcHeaderRelayMainnet(h, 2016, 0, prior);
        vm.expectRevert(BtcHeaderRelay.BadCheckpoint.selector);
        new BtcHeaderRelayMainnet(h, 2016, cw, new uint32[](3)); // mainnet needs 10 prior timestamps
        vm.expectRevert(BtcHeaderRelay.BadCheckpoint.selector);
        new BtcHeaderRelayMainnet(slice(h, 0, 79), 2016, cw, prior);
        bytes memory badPow = abi.encodePacked(slice(h, 0, 76), bytes1(uint8(h[76]) ^ 1), slice(h, 77, 80));
        vm.expectRevert(BtcHeaderRelay.BadCheckpoint.selector);
        new BtcHeaderRelayMainnet(badPow, 2016, cw, prior);
    }

    /// forge-config: default.fuzz.runs = 500
    function testFuzz_mutated_real_header_rejected(uint256 bitIndex) public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        bytes memory h = slice(jb(k, ".chains.early.afterCheckpoint.headers"), 0, 80);
        bitIndex = bitIndex % 640;
        h[bitIndex / 8] = bytes1(uint8(h[bitIndex / 8]) ^ uint8(1 << (bitIndex % 8)));
        vm.expectRevert();
        r.submitHeaders(h);
    }

    /// forge-config: default.fuzz.runs = 500
    function testFuzz_random_headers_rejected(bytes32 a, bytes32 b, bytes16 c) public {
        string memory k = katJson();
        BtcHeaderRelayMainnet r = _mainnetRelay(k, "early");
        bytes memory h = abi.encodePacked(bytes4(a), r.bestTip(), b, bytes12(c));
        vm.expectRevert();
        r.submitHeaders(h);
    }

    // ------------------------------------------------------------------ signet-mode chains (synthetic)

    function test_mtp_rule() public {
        BtcChain memory c = newRegtestChain(1_700_000_000);
        addEmptyBlocks(c, 12);
        uint32 mtp = c.relay.medianTimePast(c.tip);
        // median of the last 11 timestamps (start + 600*2 .. start + 600*12) is start + 600*7
        assertEq(mtp, 1_700_000_000 + 600 * 7);
        (bytes memory atMedian,) = mineHeader(c.tip, keccak256("m"), mtp, REGTEST_BITS);
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.TimestampNotAboveMedian.selector, 13));
        c.relay.submitHeaders(atMedian);
        // one second above the median is fine even though it is older than the parent
        (bytes memory above,) = mineHeader(c.tip, keccak256("m"), mtp + 1, REGTEST_BITS);
        c.relay.submitHeaders(above);
        assertEq(c.relay.bestHeight(), 13);
    }

    function test_mtp_uses_checkpoint_prior_timestamps() public {
        uint32[] memory prior = new uint32[](10);
        for (uint256 i = 0; i < 10; ++i) {
            prior[i] = uint32(1_000_000 + i * 1000);
        }
        (bytes memory g, bytes32 gh) = mineHeader(bytes32(0), keccak256("g"), 1_000_000 + 9500, REGTEST_BITS);
        BtcHeaderRelay r = new BtcHeaderRelay(g, 2016, 2, prior, true);
        // window = prior(10) + checkpoint: sorted median is prior[5] = 1_005_000
        assertEq(r.medianTimePast(gh), 1_005_000);
        (bytes memory bad,) = mineHeader(gh, keccak256("c"), 1_005_000, REGTEST_BITS);
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.TimestampNotAboveMedian.selector, 2017));
        r.submitHeaders(bad);
        (bytes memory ok,) = mineHeader(gh, keccak256("c"), 1_005_001, REGTEST_BITS);
        r.submitHeaders(ok);
        assertEq(r.checkpointPriorTimestamps().length, 10);
    }

    function test_insufficient_work_signet() public {
        BtcChain memory c = newRegtestChain(1_700_000_000);
        // find a nonce whose hash is above the regtest target
        bytes memory h;
        for (uint256 nonce = 0;; ++nonce) {
            h = abi.encodePacked(
                le32(0x20000000), c.tip, keccak256("w"), le32(c.time + 600), le32(REGTEST_BITS), le32(nonce)
            );
            if (BtcLib.hashToUint(BtcLib.hash256(h)) > REGTEST_TARGET) break;
        }
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.InsufficientWork.selector, BtcLib.hash256(h)));
        c.relay.submitHeaders(h);
    }

    function test_reorg_to_heavier_chain_and_back() public {
        BtcChain memory a = newRegtestChain(1_700_000_000);
        BtcHeaderRelay r = a.relay;
        addEmptyBlocks(a, 1);
        bytes32 a1 = a.tip;
        BtcChain memory b = BtcChain(r, a1, 1, a.time);
        addEmptyBlocks(a, 4); // a2..a5
        bytes32 a3 = r.blockHashAt(3);
        bytes32 a5 = a.tip;
        assertEq(r.confirmations(a5), 1);

        // lighter fork from a3: stored, never best
        BtcChain memory light = BtcChain(r, a3, 3, uint32(r.getHeader(a3).timestamp) + 1);
        addEmptyBlocks(light, 1);
        assertEq(r.bestTip(), a5);
        assertEq(r.confirmations(light.tip), 0);
        assertTrue(r.isKnown(light.tip));

        // heavier but shorter fork from a1: one block with ~32x the work of a regtest block
        b.time += 600;
        (bytes memory hb2, bytes32 b2) = mineHeader(a1, keccak256("b2"), b.time, 0x2003ffff);
        vm.expectEmit(true, true, false, true, address(r));
        emit BtcHeaderRelay.Reorg(a5, b2, 1);
        r.submitHeaders(hb2);
        assertEq(r.bestTip(), b2);
        assertEq(r.bestHeight(), 2);
        assertEq(r.confirmations(a5), 0);
        assertEq(r.confirmations(a3), 0);
        assertEq(r.confirmations(a1), 2);
        assertEq(r.blockHashAt(3), bytes32(0));
        b.tip = b2;
        b.height = 2;
        addEmptyBlocks(b, 1); // b3 overwrites the stale index entry at height 3
        assertEq(r.blockHashAt(3), b.tip);
        assertEq(r.confirmations(a3), 0);

        // A becomes heavier again: a6 with more work than the B branch
        a.time += 600;
        (bytes memory ha6, bytes32 a6) = mineHeader(a5, keccak256("a6"), a.time, 0x2001ffff);
        r.submitHeaders(ha6);
        assertEq(r.bestTip(), a6);
        assertEq(r.bestHeight(), 6);
        assertEq(r.blockHashAt(1), a1);
        assertEq(r.blockHashAt(3), a3);
        assertEq(r.blockHashAt(5), a5);
        assertEq(r.confirmations(b2), 0);
        assertEq(r.confirmations(a3), 4);
        assertEq(r.confirmations(a1), 6);
        // every best-chain entry links to the next
        for (uint256 h = 1; h <= 6; ++h) {
            assertEq(r.getHeader(r.blockHashAt(h)).parent, r.blockHashAt(h - 1));
        }
    }

    function test_equal_work_fork_does_not_reorg() public {
        BtcChain memory a = newRegtestChain(1_700_000_000);
        BtcHeaderRelay r = a.relay;
        addEmptyBlocks(a, 2);
        BtcChain memory f = BtcChain(r, r.blockHashAt(1), 1, uint32(r.getHeader(r.blockHashAt(1)).timestamp) + 1);
        addEmptyBlocks(f, 1);
        assertEq(r.bestTip(), a.tip, "first seen wins on equal work");
    }

    function test_unknown_block_views() public {
        BtcChain memory a = newRegtestChain(1_700_000_000);
        assertEq(a.relay.confirmations(keccak256("nope")), 0);
        assertFalse(a.relay.isInBestChain(keccak256("nope")));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.UnknownBlock.selector, keccak256("nope")));
        a.relay.merkleRootOf(keccak256("nope"));
        vm.expectRevert(abi.encodeWithSelector(BtcHeaderRelay.UnknownBlock.selector, keccak256("nope")));
        a.relay.heightOf(keccak256("nope"));
        assertEq(a.relay.blockHashAt(5), bytes32(0));
    }

    /// forge-config: default.fuzz.runs = 200
    function testFuzz_signet_random_mutation_rejected(uint256 bitIndex) public {
        BtcChain memory c = newRegtestChain(1_700_000_000);
        addEmptyBlocks(c, 11);
        c.time += 600;
        (bytes memory h,) = mineHeader(c.tip, keccak256("z"), c.time, REGTEST_BITS);
        bitIndex = bitIndex % 640;
        // nonce/version/merkle/time bits only change the hash; prev bits break the link
        h[bitIndex / 8] = bytes1(uint8(h[bitIndex / 8]) ^ uint8(1 << (bitIndex % 8)));
        bytes32 hash = BtcLib.hash256(h);
        (uint256 target, bool neg, bool ovf) = BtcLib.decodeCompact(BtcLib.headerBits(h));
        bool parentKnown = c.relay.isKnown(BtcLib.headerPrevHash(h));
        bool ok = parentKnown && !neg && !ovf && target != 0 && target <= c.relay.POW_LIMIT()
            && BtcLib.hashToUint(hash) <= target && BtcLib.headerTimestamp(h) > c.relay.medianTimePast(c.tip);
        if (!ok) {
            vm.expectRevert();
            c.relay.submitHeaders(h);
        } else {
            // a mutation that still satisfies every rule is a different valid header (signet mode only)
            c.relay.submitHeaders(h);
            assertTrue(c.relay.isKnown(hash));
        }
    }
}
