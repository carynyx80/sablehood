// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IKeyedVerifier {
    function verify(bytes32 digest, bytes calldata key, bytes calldata sig) external view returns (bool);
}
