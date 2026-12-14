// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IKeyedVerifier} from "../interfaces/IKeyedVerifier.sol";

/// @title EcdsaVerifier
/// @notice secp256k1 ECDSA over a raw 32-byte digest (no message prefix). `key = abi.encode(address signer)`,
///         `sig = r ‖ s ‖ v` (65 bytes). Rejects high-s (s > n/2), v not in {27, 28}, a zero signer and malformed
///         input by returning false; never reverts.
contract EcdsaVerifier is IKeyedVerifier {
    /// secp256k1n / 2
    uint256 internal constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function verify(bytes32 digest, bytes calldata key, bytes calldata sig) external pure returns (bool) {
        if (key.length != 32 || sig.length != 65) return false;
        uint256 keyWord;
        bytes32 r;
        uint256 s;
        uint8 v;
        assembly ("memory-safe") {
            keyWord := calldataload(key.offset)
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (keyWord >> 160 != 0 || keyWord == 0) return false;
        if (v != 27 && v != 28) return false;
        if (s > HALF_N) return false;
        address rec = ecrecover(digest, v, r, bytes32(s));
        // forge-lint: disable-next-line(unsafe-typecast)
        return rec != address(0) && rec == address(uint160(keyWord)); // upper 96 bits checked zero above
    }
}
