// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IWotsVerifier} from "../../../src/interfaces/IWotsVerifier.sol";

/// Test-only verifier that accepts every signature. Used only to fuzz the vault's own bookkeeping (leaf bitmap,
/// balances) at high run counts without a signer; every signature-security property is tested with the real
/// WotsVerifier.
contract AcceptAllVerifier is IWotsVerifier {
    function verify(bytes32, bytes32, uint32, bytes calldata) external pure returns (bool) {
        return true;
    }

    function SIG_BYTES() external pure returns (uint256) {
        return 2500;
    }

    function LEAVES() external pure returns (uint256) {
        return 1024;
    }
}
