// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IWotsVerifier} from "../../../src/interfaces/IWotsVerifier.sol";

/// TEST ONLY. Stands in for WotsVerifier until the real one exists: accepts exactly the (digest, root, leaf)
/// triples that were pre-registered with `approve`, with a signature of SIG_BYTES bytes whose first 32 bytes
/// are the digest. Anything else returns false (never reverts), like the real verifier.
contract WotsVerifierStub is IWotsVerifier {
    mapping(bytes32 => bool) public approved;

    function approve(bytes32 digest, bytes32 root, uint32 leaf) external returns (bytes memory sig) {
        approved[keccak256(abi.encode(digest, root, leaf))] = true;
        sig = new bytes(2500);
        assembly {
            mstore(add(sig, 32), digest)
        }
    }

    function verify(bytes32 digest, bytes32 root, uint32 leaf, bytes calldata sig) external view returns (bool) {
        if (sig.length != 2500) return false;
        if (bytes32(sig[0:32]) != digest) return false;
        return approved[keccak256(abi.encode(digest, root, leaf))];
    }

    function SIG_BYTES() external pure returns (uint256) {
        return 2500;
    }

    function LEAVES() external pure virtual returns (uint256) {
        return 1024;
    }
}

/// TEST ONLY. Verifier reporting a different tree size; the governor must refuse it.
contract WotsVerifierWrongLeaves is WotsVerifierStub {
    function LEAVES() external pure override returns (uint256) {
        return 512;
    }
}
