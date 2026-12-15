// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {BtcLib} from "../../src/bridge/BtcLib.sol";
import {BtcHeaderRelay} from "../../src/bridge/BtcHeaderRelay.sol";

/// @dev External wrapper so tests can `vm.expectRevert` on library code and fuzz it.
contract BtcLibHarness {
    function hash256(bytes memory b) external view returns (bytes32) {
        return BtcLib.hash256(b);
    }

    function decodeCompact(uint32 bits) external pure returns (uint256, bool, bool) {
        return BtcLib.decodeCompact(bits);
    }

    function targetFromBits(uint32 bits, uint256 limit) external pure returns (uint256) {
        return BtcLib.targetFromBits(bits, limit);
    }

    function encodeCompact(uint256 t) external pure returns (uint32) {
        return BtcLib.encodeCompact(t);
    }

    function retarget(uint32 bits, uint256 first, uint256 last, uint256 limit) external pure returns (uint32) {
        return BtcLib.retarget(bits, first, last, limit);
    }

    function work(uint32 bits) external pure returns (uint256) {
        return BtcLib.work(bits);
    }

    function verifyMerkle(bytes32 leaf, bytes32[] memory proof, uint256 index, bytes32 root)
        external
        view
        returns (bool)
    {
        return BtcLib.verifyMerkle(leaf, proof, index, root);
    }

    function readVarint(bytes memory data) external pure returns (uint256 v, uint256 next) {
        return BtcLib.readVarint(data, 0);
    }

    function parseTx(bytes memory raw) external pure returns (BtcLib.TxOutput[] memory) {
        return BtcLib.parseTx(raw);
    }

    function parseInputs(bytes memory raw) external pure returns (BtcLib.TxInput[] memory) {
        return BtcLib.parseInputs(raw);
    }

    function isWithdrawalScript(bytes memory s) external pure returns (bool) {
        return BtcLib.isWithdrawalScript(s);
    }

    function header(bytes memory h) external pure returns (bytes32 prev, bytes32 root, uint32 ts, uint32 bits) {
        return (BtcLib.headerPrevHash(h), BtcLib.headerMerkleRoot(h), BtcLib.headerTimestamp(h), BtcLib.headerBits(h));
    }
}

/// @dev Shared helpers: KAT access and a regtest-difficulty chain builder (test-only synthetic data).
abstract contract BtcTestBase is Test {
    uint32 internal constant REGTEST_BITS = 0x207fffff;
    uint256 internal constant REGTEST_TARGET = uint256(0x7fffff) << 232;

    string internal constant KAT_PATH = "../../kat/btc.json";

    /// @dev Read kat/btc.json into memory. Keep it in memory (never storage): the file is ~1 MB.
    function katJson() internal view returns (string memory) {
        return vm.readFile(KAT_PATH);
    }

    function ju(string memory k, string memory path) internal pure returns (uint256) {
        return vm.parseJsonUint(k, path);
    }

    function jb(string memory k, string memory path) internal pure returns (bytes memory) {
        return vm.parseJsonBytes(k, path);
    }

    function jb32(string memory k, string memory path) internal pure returns (bytes32) {
        return vm.parseJsonBytes32(k, path);
    }

    function jbool(string memory k, string memory path) internal pure returns (bool) {
        return vm.parseJsonBool(k, path);
    }

    function js(string memory k, string memory path) internal pure returns (string memory) {
        return vm.parseJsonString(k, path);
    }

    function p(string memory a, uint256 i, string memory b) internal pure returns (string memory) {
        return string.concat(a, "[", vm.toString(i), "]", b);
    }

    function p2(string memory a, uint256 i, string memory b, uint256 j, string memory c)
        internal
        pure
        returns (string memory)
    {
        return string.concat(a, "[", vm.toString(i), "]", b, "[", vm.toString(j), "]", c);
    }

    // ------------------------------------------------------------------ encoding helpers

    function le32(uint256 v) internal pure returns (bytes4) {
        return bytes4(uint32(BtcLib.reverse256(v) >> 224));
    }

    function le64(uint256 v) internal pure returns (bytes8) {
        return bytes8(uint64(BtcLib.reverse256(v) >> 192));
    }

    function varint(uint256 n) internal pure returns (bytes memory) {
        if (n < 0xfd) return abi.encodePacked(uint8(n));
        if (n <= 0xffff) return abi.encodePacked(uint8(0xfd), bytes2(uint16(BtcLib.reverse256(n) >> 240)));
        return abi.encodePacked(uint8(0xfe), le32(n));
    }

    function slice(bytes memory b, uint256 from, uint256 to) internal pure returns (bytes memory out) {
        out = new bytes(to - from);
        for (uint256 i = from; i < to; ++i) {
            out[i - from] = b[i];
        }
    }

    // ------------------------------------------------------------------ synthetic transactions

    function p2wsh(bytes32 scriptHash) internal pure returns (bytes memory) {
        return abi.encodePacked(hex"0020", scriptHash);
    }

    function p2wpkh(bytes20 h) internal pure returns (bytes memory) {
        return abi.encodePacked(hex"0014", h);
    }

    /// @dev A stripped tx with `nIn` inputs (unique outpoints derived from salt) and the given outputs.
    function buildTx(uint256 salt, uint256 nIn, bytes[] memory scripts, uint64[] memory values)
        internal
        pure
        returns (bytes memory raw)
    {
        raw = abi.encodePacked(le32(2), varint(nIn));
        for (uint256 i = 0; i < nIn; ++i) {
            raw = abi.encodePacked(raw, keccak256(abi.encode(salt, i)), le32(i), uint8(0), hex"ffffffff");
        }
        raw = abi.encodePacked(raw, varint(scripts.length));
        for (uint256 i = 0; i < scripts.length; ++i) {
            raw = abi.encodePacked(raw, le64(values[i]), varint(scripts[i].length), scripts[i]);
        }
        raw = abi.encodePacked(raw, le32(0));
    }

    /// @dev A stripped tx spending (prevTxid, prevVouts[i]) for each i; `salt` goes into nLockTime so
    ///      otherwise identical transactions get distinct txids.
    function spendTx(
        uint32 salt,
        bytes32 prevTxid,
        uint32[] memory prevVouts,
        bytes[] memory scripts,
        uint64[] memory values
    ) internal pure returns (bytes memory raw) {
        raw = abi.encodePacked(le32(2), varint(prevVouts.length));
        for (uint256 i = 0; i < prevVouts.length; ++i) {
            raw = abi.encodePacked(raw, prevTxid, le32(prevVouts[i]), uint8(0), hex"ffffffff");
        }
        raw = abi.encodePacked(raw, varint(scripts.length));
        for (uint256 i = 0; i < scripts.length; ++i) {
            raw = abi.encodePacked(raw, le64(values[i]), varint(scripts[i].length), scripts[i]);
        }
        raw = abi.encodePacked(raw, le32(salt));
    }

    function oneOutputTx(uint256 salt, bytes memory script, uint64 value) internal pure returns (bytes memory) {
        bytes[] memory s = new bytes[](2);
        uint64[] memory v = new uint64[](2);
        s[0] = script;
        v[0] = value;
        s[1] = p2wpkh(bytes20(keccak256(abi.encode("change", salt))));
        v[1] = 12_345;
        return buildTx(salt, 1, s, v);
    }

    // ------------------------------------------------------------------ merkle (Bitcoin pairing)

    function merkleRoot(bytes32[] memory leaves) internal view returns (bytes32) {
        bytes32[] memory level = leaves;
        uint256 n = level.length;
        while (n > 1) {
            uint256 m = (n + 1) / 2;
            bytes32[] memory next = new bytes32[](m);
            for (uint256 i = 0; i < m; ++i) {
                bytes32 a = level[2 * i];
                bytes32 b = 2 * i + 1 < n ? level[2 * i + 1] : a;
                next[i] = BtcLib.hash256Pair(a, b);
            }
            level = next;
            n = m;
        }
        return level[0];
    }

    function merkleProof(bytes32[] memory leaves, uint256 index) internal view returns (bytes32[] memory proof) {
        uint256 depth = 0;
        for (uint256 n = leaves.length; n > 1; n = (n + 1) / 2) {
            ++depth;
        }
        proof = new bytes32[](depth);
        bytes32[] memory level = leaves;
        uint256 len = level.length;
        uint256 idx = index;
        for (uint256 d = 0; d < depth; ++d) {
            uint256 sib = idx ^ 1;
            proof[d] = sib < len ? level[sib] : level[idx];
            uint256 m = (len + 1) / 2;
            bytes32[] memory next = new bytes32[](m);
            for (uint256 i = 0; i < m; ++i) {
                bytes32 a = level[2 * i];
                bytes32 b = 2 * i + 1 < len ? level[2 * i + 1] : a;
                next[i] = BtcLib.hash256Pair(a, b);
            }
            level = next;
            len = m;
            idx >>= 1;
        }
    }

    // ------------------------------------------------------------------ regtest chain (synthetic)

    struct BtcChain {
        BtcHeaderRelay relay;
        bytes32 tip;
        uint256 height;
        uint32 time;
    }

    function mineHeader(bytes32 prev, bytes32 root, uint32 ts, uint32 bits)
        internal
        view
        returns (bytes memory h, bytes32 hash)
    {
        (uint256 target,,) = BtcLib.decodeCompact(bits);
        for (uint256 nonce = 0;; ++nonce) {
            h = abi.encodePacked(le32(0x20000000), prev, root, le32(ts), le32(bits), le32(nonce));
            hash = BtcLib.hash256(h);
            if (BtcLib.hashToUint(hash) <= target) return (h, hash);
        }
    }

    /// @dev Deploys a SIGNET_MODE relay checkpointed at a mined regtest-difficulty "genesis" (height 0).
    function newRegtestChain(uint32 startTime) internal returns (BtcChain memory c) {
        (bytes memory h, bytes32 hash) = mineHeader(bytes32(0), keccak256("genesis"), startTime, REGTEST_BITS);
        c.relay = new BtcHeaderRelay(h, 0, BtcLib.work(REGTEST_BITS), new uint32[](0), true);
        c.tip = hash;
        c.height = 0;
        c.time = startTime;
    }

    /// @dev Mine and submit one block with the given txids on top of the chain tip.
    function addBlock(BtcChain memory c, bytes32[] memory txids) internal returns (bytes32 hash) {
        c.time += 600;
        bytes memory h;
        (h, hash) = mineHeader(c.tip, merkleRoot(txids), c.time, REGTEST_BITS);
        c.relay.submitHeaders(h);
        c.tip = hash;
        c.height += 1;
    }

    function addEmptyBlocks(BtcChain memory c, uint256 n) internal {
        if (n == 0) return;
        bytes memory batch;
        for (uint256 i = 0; i < n; ++i) {
            c.time += 600;
            (bytes memory h, bytes32 hash) =
                mineHeader(c.tip, keccak256(abi.encode("coinbase", c.height + 1)), c.time, REGTEST_BITS);
            batch = abi.encodePacked(batch, h);
            c.tip = hash;
            c.height += 1;
        }
        c.relay.submitHeaders(batch);
    }

    struct Inclusion {
        bytes32 blockHash;
        bytes raw;
        bytes32[] proof;
        uint256 txIndex;
    }

    /// @dev Put `raw` into a new block (at position `pos` among `fillers + 1` txs), then add `confs - 1`
    ///      empty blocks so the block has `confs` confirmations.
    function includeTx(BtcChain memory c, bytes memory raw, uint256 fillers, uint256 pos, uint256 confs)
        internal
        returns (Inclusion memory inc)
    {
        bytes32[] memory ids = new bytes32[](fillers + 1);
        uint256 f = 0;
        for (uint256 i = 0; i < ids.length; ++i) {
            ids[i] = i == pos ? BtcLib.hash256(raw) : keccak256(abi.encode("filler", c.height, f++));
        }
        inc.blockHash = addBlock(c, ids);
        inc.raw = raw;
        inc.proof = merkleProof(ids, pos);
        inc.txIndex = pos;
        addEmptyBlocks(c, confs - 1);
    }
}
