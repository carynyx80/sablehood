// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {WotsVerifier} from "../../../src/core/WotsVerifier.sol";

/// Test-only: exposes the verifier's internal digits / checksum / intermediate values for KAT checks.
contract WotsVerifierHarness is WotsVerifier {
    function checksum(bytes32 m) external pure returns (uint256) {
        return _checksum(m);
    }

    function digits(bytes32 m) external pure returns (uint256[67] memory d) {
        uint256 c = _checksum(m);
        for (uint256 i; i < 67; ++i) {
            d[i] = _digit(m, c, i);
        }
    }

    /// pubSeed, pkLeaf(leaf), merkleRoot and account root recomputed from a 2,500-byte signature.
    function intermediates(bytes32 m, uint32 leaf, bytes calldata sig)
        external
        pure
        returns (bytes32 pubSeed, bytes32 pk, bytes32 merkleRoot, bytes32 root)
    {
        require(sig.length == 2500 && leaf < 1024, "harness: bad input");
        uint256 off;
        assembly {
            off := sig.offset
            pubSeed := calldataload(add(off, 4))
        }
        (pk, merkleRoot, root) = _compute(m, leaf, off);
    }

    function sigLeaf(bytes calldata sig) external pure returns (uint256) {
        uint256 off;
        assembly {
            off := sig.offset
        }
        return _sigLeaf(off);
    }
}
