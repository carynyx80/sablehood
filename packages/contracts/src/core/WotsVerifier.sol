// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IWotsVerifier} from "../interfaces/IWotsVerifier.sol";
import {IKeyedVerifier} from "../interfaces/IKeyedVerifier.sol";

/// @title WotsVerifier
/// @notice Stateless WOTS+ (w = 16, n = 32, len = 67) + Merkle (height 10) verifier, Appendix Q5.7.
/// @dev Signature layout (Q5.6, 2,500 bytes): u32 leaf | pubSeed | sigma_0..sigma_66 | auth_0..auth_9.
///      ADRS = (type << 224) | (leaf << 192) | (chain << 160) | (step << 128) | (height << 96) | (index << 64).
///      Memory: one 96-byte scratch region [pubSeed | ADRS | x] reused for every chain step and one 2,208-byte
///      buffer [pubSeed | ADRS(1, leaf) | e_0 .. e_66] for the leaf compression, which is then reused for the
///      Merkle climb and the account-root hash. Nothing is allocated inside the loops. Malformed input returns
///      false; nothing in the verification path reverts.
contract WotsVerifier is IWotsVerifier, IKeyedVerifier {
    uint256 internal constant _SIG_BYTES = 2500;
    uint256 internal constant _LEAVES = 1024;
    /// 1 in the ADRS step field (bits 128..159).
    uint256 internal constant STEP_ONE = 1 << 128;

    /// @inheritdoc IWotsVerifier
    function SIG_BYTES() external pure returns (uint256) {
        return _SIG_BYTES;
    }

    /// @inheritdoc IWotsVerifier
    function LEAVES() external pure returns (uint256) {
        return _LEAVES;
    }

    /// @inheritdoc IWotsVerifier
    function verify(bytes32 digest, bytes32 root, uint32 leaf, bytes calldata sig) external pure returns (bool) {
        return _verify(digest, root, leaf, sig);
    }

    /// @notice IKeyedVerifier form for the router: `key = abi.encode(bytes32 root, uint32 leaf)` (64 bytes).
    /// @dev A key of any other length, or with a leaf word >= 1024 (which also covers non-canonical uint32
    ///      encodings), returns false.
    function verify(bytes32 digest, bytes calldata key, bytes calldata sig) external pure returns (bool) {
        if (key.length != 64) return false;
        bytes32 root;
        uint256 leafWord;
        assembly ("memory-safe") {
            root := calldataload(key.offset)
            leafWord := calldataload(add(key.offset, 32))
        }
        if (leafWord >= _LEAVES) return false;
        return _verify(digest, root, uint32(leafWord), sig);
    }

    function _verify(bytes32 digest, bytes32 root, uint32 leaf, bytes calldata sig) internal pure returns (bool) {
        if (sig.length != _SIG_BYTES || leaf >= _LEAVES) return false;
        uint256 off;
        assembly ("memory-safe") {
            off := sig.offset
        }
        if (_sigLeaf(off) != leaf) return false;
        (,, bytes32 computed) = _compute(digest, leaf, off);
        return computed == root;
    }

    /// @dev u32 big-endian leaf header at sig[0..4].
    function _sigLeaf(uint256 off) internal pure returns (uint256 l) {
        assembly ("memory-safe") {
            l := shr(224, calldataload(off))
        }
    }

    /// @dev Q5.5 checksum C = sum_{i<64} (15 - d[i]) over the 64 message nibbles (0..960).
    function _checksum(bytes32 m) internal pure returns (uint256 c) {
        assembly ("memory-safe") {
            for { let j := 0 } lt(j, 32) { j := add(j, 1) } {
                let b := byte(j, m)
                c := add(c, sub(30, add(shr(4, b), and(b, 0x0f))))
            }
        }
    }

    /// @dev Q5.5 digit `c` (0..66) of digest `m`, given its checksum `csum`.
    function _digit(bytes32 m, uint256 csum, uint256 c) internal pure returns (uint256 d) {
        assembly ("memory-safe") {
            switch lt(c, 64)
            case 1 { d := and(shr(shl(2, iszero(and(c, 1))), byte(shr(1, c), m)), 0x0f) }
            default { d := and(shr(shl(2, sub(66, c)), csum), 0x0f) }
        }
    }

    /// @dev Q5.7 steps 2-6 without the length / range / header checks (callers do those).
    ///      `off` is the calldata offset of a 2,500-byte signature.
    /// @return pk the leaf public key pkLeaf(leaf), @return merkleRoot node(10, 0), @return root the account root.
    function _compute(bytes32 m, uint32 leaf, uint256 off)
        internal
        pure
        returns (bytes32 pk, bytes32 merkleRoot, bytes32 root)
    {
        uint256 csum = _checksum(m);
        assembly ("memory-safe") {
            let scratch := mload(0x40) // [pubSeed | ADRS | x], 96 bytes
            let buf := add(scratch, 96) // [pubSeed | ADRS | e_0 .. e_66], 2,208 bytes
            // Signature byte offsets: pubSeed 4, sigma_0 36, auth_0 2180.
            {
                let pubSeed := calldataload(add(off, 4))
                mstore(scratch, pubSeed)
                mstore(buf, pubSeed)
            }

            // Chains: e_c = chain(sigma_c, leaf, c, d[c], 15 - d[c]) written to buf[64 + 32c].
            // ADRS(type 0 CHAIN, leaf, chain c, step s) lives in one word; the step is bumped by adding 1 << 128.
            for { let c := 0 } lt(c, 67) { c := add(c, 1) } {
                let adrs := or(shl(192, leaf), shl(160, c))
                let end := or(adrs, shl(128, 15))
                switch lt(c, 64)
                case 1 { adrs := or(adrs, shl(128, and(shr(shl(2, iszero(and(c, 1))), byte(shr(1, c), m)), 0x0f))) }
                default { adrs := or(adrs, shl(128, and(shr(shl(2, sub(66, c)), csum), 0x0f))) }

                let x := calldataload(add(add(off, 36), shl(5, c)))
                for {} lt(adrs, end) { adrs := add(adrs, STEP_ONE) } {
                    mstore(add(scratch, 32), adrs)
                    mstore(add(scratch, 64), x)
                    x := keccak256(scratch, 96)
                }
                mstore(add(add(buf, 64), shl(5, c)), x)
            }

            // Leaf public key: H(pubSeed | ADRS(type=1, leaf) | e_0 .. e_66), 2,208-byte input.
            mstore(add(buf, 32), or(shl(224, 1), shl(192, leaf)))
            pk := keccak256(buf, 2208)

            // Merkle climb over the 128-byte prefix of buf: [pubSeed | ADRS(2, h+1, idx>>1) | left | right].
            let x := pk
            let idx := leaf
            let auth := add(off, 2180)
            for { let h := 0 } lt(h, 10) { h := add(h, 1) } {
                let sib := calldataload(add(auth, shl(5, h)))
                mstore(add(buf, 32), or(shl(224, 2), or(shl(96, add(h, 1)), shl(64, shr(1, idx)))))
                switch and(idx, 1)
                case 0 {
                    mstore(add(buf, 64), x)
                    mstore(add(buf, 96), sib)
                }
                default {
                    mstore(add(buf, 64), sib)
                    mstore(add(buf, 96), x)
                }
                x := keccak256(buf, 128)
                idx := shr(1, idx)
            }
            merkleRoot := x

            // Account root: H(pubSeed | ADRS(type=3) | merkleRoot), 96-byte input.
            mstore(add(buf, 32), shl(224, 3))
            mstore(add(buf, 64), x)
            root := keccak256(buf, 96)
        }
    }
}
