// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title BtcLib
/// @notice Verify-only Bitcoin primitives: double-SHA256, 80-byte header fields, compact targets
///         (Bitcoin Core `arith_uint256` semantics), retarget, chainwork, Merkle inclusion proofs and
///         stripped-transaction parsing. Every loop is bounded by its input length.
/// @dev Hashes are handled in Bitcoin's internal byte order (the raw sha256d output). A hash is
///      compared with a target after reversing it into a little-endian uint256.
library BtcLib {
    uint256 internal constant HEADER_SIZE = 80;
    uint256 internal constant RETARGET_INTERVAL = 2016;
    uint256 internal constant TARGET_TIMESPAN = 1_209_600; // 14 days
    uint256 internal constant MAINNET_POW_LIMIT = (uint256(1) << 224) - 1;
    uint256 internal constant MAX_MERKLE_DEPTH = 24;
    /// @dev Bitcoin Core MAX_SIZE for CompactSize values.
    uint256 internal constant MAX_COMPACT_SIZE = 0x02000000;

    error HeaderLength();
    error BitsNegative();
    error BitsOverflow();
    error BitsZero();
    error TargetAboveLimit();
    error MerkleProofTooLong();
    error TxTruncated();
    error TxNonCanonicalVarint();
    error TxVarintTooLarge();
    error TxSegwitMarker();
    error TxNoOutputs();
    error TxTrailingBytes();
    error Tx64Bytes();

    struct TxInput {
        /// @dev txid of the spent output's transaction (internal byte order, as serialized in the outpoint)
        bytes32 prevTxid;
        uint32 prevVout;
    }

    struct TxOutput {
        uint64 value;
        /// @dev offset of the scriptPubKey inside the raw transaction (memory-relative to data start)
        uint256 scriptOffset;
        uint256 scriptLength;
    }

    // ------------------------------------------------------------------ hashing

    function hash256(bytes memory data) internal view returns (bytes32 h) {
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            if iszero(staticcall(gas(), 0x02, add(data, 32), mload(data), ptr, 32)) { revert(0, 0) }
            if iszero(staticcall(gas(), 0x02, ptr, 32, ptr, 32)) { revert(0, 0) }
            h := mload(ptr)
        }
    }

    /// @dev double-SHA256 of the 64-byte concatenation a || b (Merkle node).
    function hash256Pair(bytes32 a, bytes32 b) internal view returns (bytes32 h) {
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, a)
            mstore(add(ptr, 32), b)
            if iszero(staticcall(gas(), 0x02, ptr, 64, ptr, 32)) { revert(0, 0) }
            if iszero(staticcall(gas(), 0x02, ptr, 32, ptr, 32)) { revert(0, 0) }
            h := mload(ptr)
        }
    }

    /// @notice Byte-reverse a 32-byte word (internal order <-> display order / little-endian integer).
    function reverse256(uint256 v) internal pure returns (uint256) {
        v = ((v >> 8) & 0x00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF)
            | ((v & 0x00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF00FF) << 8);
        v = ((v >> 16) & 0x0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF)
            | ((v & 0x0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF0000FFFF) << 16);
        v = ((v >> 32) & 0x00000000FFFFFFFF00000000FFFFFFFF00000000FFFFFFFF00000000FFFFFFFF)
            | ((v & 0x00000000FFFFFFFF00000000FFFFFFFF00000000FFFFFFFF00000000FFFFFFFF) << 32);
        v = ((v >> 64) & 0x0000000000000000FFFFFFFFFFFFFFFF0000000000000000FFFFFFFFFFFFFFFF)
            | ((v & 0x0000000000000000FFFFFFFFFFFFFFFF0000000000000000FFFFFFFFFFFFFFFF) << 64);
        return (v >> 128) | (v << 128);
    }

    /// @notice A sha256d digest interpreted as Bitcoin's little-endian uint256.
    function hashToUint(bytes32 h) internal pure returns (uint256) {
        return reverse256(uint256(h));
    }

    // ------------------------------------------------------------------ little-endian reads

    /// @dev Caller guarantees off + 4 <= data.length.
    function readLE32(bytes memory data, uint256 off) internal pure returns (uint32 v) {
        assembly ("memory-safe") {
            let w := mload(add(add(data, 32), off))
            v := or(or(byte(0, w), shl(8, byte(1, w))), or(shl(16, byte(2, w)), shl(24, byte(3, w))))
        }
    }

    /// @dev Caller guarantees off + 8 <= data.length.
    function readLE64(bytes memory data, uint256 off) internal pure returns (uint64 v) {
        return uint64(readLE32(data, off)) | (uint64(readLE32(data, off + 4)) << 32);
    }

    function readBytes32(bytes memory data, uint256 off) internal pure returns (bytes32 v) {
        assembly ("memory-safe") {
            v := mload(add(add(data, 32), off))
        }
    }

    // ------------------------------------------------------------------ headers

    function headerPrevHash(bytes memory h) internal pure returns (bytes32) {
        return readBytes32(h, 4);
    }

    function headerMerkleRoot(bytes memory h) internal pure returns (bytes32) {
        return readBytes32(h, 36);
    }

    function headerTimestamp(bytes memory h) internal pure returns (uint32) {
        return readLE32(h, 68);
    }

    function headerBits(bytes memory h) internal pure returns (uint32) {
        return readLE32(h, 72);
    }

    // ------------------------------------------------------------------ compact targets

    /// @notice arith_uint256::SetCompact, returning the negative / overflow flags.
    function decodeCompact(uint32 bits) internal pure returns (uint256 target, bool negative, bool overflow) {
        uint256 size = bits >> 24;
        uint256 word = bits & 0x007fffff;
        if (size <= 3) {
            word >>= 8 * (3 - size);
            target = word;
        } else {
            // a shift of 256 bits or more yields 0, exactly as arith_uint256's truncating shift
            target = word << (8 * (size - 3));
        }
        negative = word != 0 && (bits & 0x00800000) != 0;
        overflow = word != 0 && (size > 34 || (word > 0xff && size > 33) || (word > 0xffff && size > 32));
    }

    /// @notice DeriveTarget(): reverts on negative, overflowing, zero or above-limit targets.
    function targetFromBits(uint32 bits, uint256 powLimit) internal pure returns (uint256 target) {
        bool negative;
        bool overflow;
        (target, negative, overflow) = decodeCompact(bits);
        if (negative) revert BitsNegative();
        if (overflow) revert BitsOverflow();
        if (target == 0) revert BitsZero();
        if (target > powLimit) revert TargetAboveLimit();
    }

    /// @notice arith_uint256::GetCompact for a non-negative value.
    function encodeCompact(uint256 target) internal pure returns (uint32) {
        uint256 size = 0;
        for (uint256 t = target; t != 0; t >>= 8) {
            unchecked {
                ++size;
            }
        }
        uint256 compact;
        if (size <= 3) {
            compact = target << (8 * (3 - size));
        } else {
            compact = target >> (8 * (size - 3));
        }
        if (compact & 0x00800000 != 0) {
            compact >>= 8;
            ++size;
        }
        // casting to uint32 is safe: compact < 2^24 and size <= 33
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(compact | (size << 24));
    }

    /// @notice CalculateNextWorkRequired() with mainnet rules.
    /// @dev The multiplication wraps modulo 2^256 like arith_uint256; with targets bounded by the
    ///      mainnet PoW limit (2^224) and timespans by 4 * 14 days it never does.
    function retarget(uint32 prevBits, uint256 firstTime, uint256 lastTime, uint256 powLimit)
        internal
        pure
        returns (uint32)
    {
        uint256 actual;
        if (lastTime <= firstTime || lastTime - firstTime < TARGET_TIMESPAN / 4) {
            actual = TARGET_TIMESPAN / 4;
        } else if (lastTime - firstTime > TARGET_TIMESPAN * 4) {
            actual = TARGET_TIMESPAN * 4;
        } else {
            actual = lastTime - firstTime;
        }
        (uint256 t,,) = decodeCompact(prevBits);
        unchecked {
            t = t * actual;
        }
        t /= TARGET_TIMESPAN;
        if (t > powLimit) t = powLimit;
        return encodeCompact(t);
    }

    /// @notice GetBlockProof(): 2^256 / (target + 1), computed as ~t / (t + 1) + 1; 0 for invalid nBits.
    function work(uint32 bits) internal pure returns (uint256) {
        (uint256 t, bool negative, bool overflow) = decodeCompact(bits);
        if (negative || overflow || t == 0) return 0;
        if (t == type(uint256).max) return 1;
        return (~t / (t + 1)) + 1;
    }

    // ------------------------------------------------------------------ merkle

    /// @notice Verify that `leaf` sits at `index` under `root`. Reverts if the proof exceeds 24 levels;
    ///         returns false for an index that does not fit the proof height or any mismatch.
    function verifyMerkle(bytes32 leaf, bytes32[] memory proof, uint256 index, bytes32 root)
        internal
        view
        returns (bool)
    {
        uint256 n = proof.length;
        if (n > MAX_MERKLE_DEPTH) revert MerkleProofTooLong();
        if (index >> n != 0) return false;
        bytes32 h = leaf;
        for (uint256 i = 0; i < n; ++i) {
            h = (index & 1 == 1) ? hash256Pair(proof[i], h) : hash256Pair(h, proof[i]);
            index >>= 1;
        }
        return h == root;
    }

    // ------------------------------------------------------------------ transactions

    /// @notice Canonical CompactSize at `off`. Reverts on truncation, non-canonical encodings and
    ///         values above Bitcoin Core's MAX_SIZE (0x02000000).
    function readVarint(bytes memory data, uint256 off) internal pure returns (uint256 v, uint256 next) {
        uint256 len = data.length;
        if (off >= len) revert TxTruncated();
        uint256 first = uint8(data[off]);
        if (first < 0xfd) return (first, off + 1);
        if (first == 0xfd) {
            if (off + 3 > len) revert TxTruncated();
            v = uint256(uint8(data[off + 1])) | (uint256(uint8(data[off + 2])) << 8);
            if (v < 0xfd) revert TxNonCanonicalVarint();
            next = off + 3;
        } else if (first == 0xfe) {
            if (off + 5 > len) revert TxTruncated();
            v = readLE32(data, off + 1);
            if (v < 0x10000) revert TxNonCanonicalVarint();
            next = off + 5;
        } else {
            if (off + 9 > len) revert TxTruncated();
            v = readLE64(data, off + 1);
            if (v < 0x100000000) revert TxNonCanonicalVarint();
            next = off + 9;
        }
        if (v > MAX_COMPACT_SIZE) revert TxVarintTooLarge();
    }

    /// @notice Parse a stripped (non-witness) transaction and return its outputs.
    /// @dev Rejects 64-byte transactions (Merkle second-preimage), the BIP-144 marker / zero inputs,
    ///      zero outputs, truncation, non-canonical varints and trailing bytes. Input and output
    ///      counts are checked against the remaining length before looping, so loops are bounded
    ///      by `raw.length / 41` and `raw.length / 9`.
    function parseTx(bytes memory raw) internal pure returns (TxOutput[] memory outs) {
        uint256 len = raw.length;
        if (len == 64) revert Tx64Bytes();
        if (len < 4) revert TxTruncated();
        uint256 off = 4;
        uint256 nIn;
        (nIn, off) = readVarint(raw, off);
        if (nIn == 0) revert TxSegwitMarker();
        if (nIn * 41 > len - off) revert TxTruncated();
        for (uint256 i = 0; i < nIn; ++i) {
            off += 36; // outpoint
            uint256 sl;
            (sl, off) = readVarint(raw, off);
            off += sl + 4; // scriptSig + sequence
            if (off > len) revert TxTruncated();
        }
        uint256 nOut;
        (nOut, off) = readVarint(raw, off);
        if (nOut == 0) revert TxNoOutputs();
        if (nOut * 9 > len - off) revert TxTruncated();
        outs = new TxOutput[](nOut);
        for (uint256 i = 0; i < nOut; ++i) {
            if (off + 8 > len) revert TxTruncated();
            uint64 value = readLE64(raw, off);
            off += 8;
            uint256 sl;
            (sl, off) = readVarint(raw, off);
            if (off + sl > len) revert TxTruncated();
            outs[i] = TxOutput({value: value, scriptOffset: off, scriptLength: sl});
            off += sl;
        }
        if (off + 4 > len) revert TxTruncated();
        if (off + 4 != len) revert TxTrailingBytes();
    }

    /// @notice Outpoints spent by a stripped transaction, in input order.
    /// @dev Same input walk and bounds as `parseTx` (zero inputs, truncation, non-canonical varints revert);
    ///      call it on a transaction `parseTx` accepted to also have the outputs and trailer checked.
    function parseInputs(bytes memory raw) internal pure returns (TxInput[] memory ins) {
        uint256 len = raw.length;
        if (len < 4) revert TxTruncated();
        uint256 off = 4;
        uint256 nIn;
        (nIn, off) = readVarint(raw, off);
        if (nIn == 0) revert TxSegwitMarker();
        if (nIn * 41 > len - off) revert TxTruncated();
        ins = new TxInput[](nIn);
        for (uint256 i = 0; i < nIn; ++i) {
            if (off + 36 > len) revert TxTruncated();
            ins[i] = TxInput({prevTxid: readBytes32(raw, off), prevVout: readLE32(raw, off + 32)});
            off += 36;
            uint256 sl;
            (sl, off) = readVarint(raw, off);
            off += sl + 4; // scriptSig + sequence
            if (off > len) revert TxTruncated();
        }
    }

    /// @notice If output `o` of `raw` is P2WSH (0x0020 || 32 bytes), return (true, witnessScriptHash).
    function p2wshHash(bytes memory raw, TxOutput memory o) internal pure returns (bool, bytes32) {
        if (o.scriptLength != 34) return (false, bytes32(0));
        if (raw[o.scriptOffset] != 0x00 || raw[o.scriptOffset + 1] != 0x20) return (false, bytes32(0));
        return (true, readBytes32(raw, o.scriptOffset + 2));
    }

    /// @notice keccak256 of output `o`'s scriptPubKey bytes.
    function scriptKeccak(bytes memory raw, TxOutput memory o) internal pure returns (bytes32 h) {
        uint256 off = o.scriptOffset;
        uint256 l = o.scriptLength;
        assembly ("memory-safe") {
            h := keccak256(add(add(raw, 32), off), l)
        }
    }

    /// @notice True for standard P2WPKH, P2WSH, P2TR, P2PKH and P2SH output scripts (exact patterns).
    function isWithdrawalScript(bytes memory s) internal pure returns (bool) {
        uint256 n = s.length;
        if (n == 22) return s[0] == 0x00 && s[1] == 0x14;
        if (n == 34) return (s[0] == 0x00 || s[0] == 0x51) && s[1] == 0x20;
        if (n == 25) {
            return s[0] == 0x76 && s[1] == 0xa9 && s[2] == 0x14 && s[23] == 0x88 && s[24] == 0xac;
        }
        if (n == 23) return s[0] == 0xa9 && s[1] == 0x14 && s[22] == 0x87;
        return false;
    }
}
