// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IWotsVerifier {
    /// Returns true iff sig is a valid WOTS+ signature of digest under root at leaf. Never reverts on bad input.
    function verify(bytes32 digest, bytes32 root, uint32 leaf, bytes calldata sig) external view returns (bool);
    function SIG_BYTES() external pure returns (uint256); // 2500
    function LEAVES() external pure returns (uint256); // 1024
}
