// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice The slice of the third-party Pons v2 launch protocol that LaunchRegistry reads.
/// @dev Written from the factory's published integration docs (https://docs.ponsfamily.com/v2, "Reading state")
///      and the verified PonsV2LaunchFactory / PonsV2BondingCurve sources on the Robinhood Chain explorer.
///      Field order and types of `LaunchedToken` must match the factory exactly, because the record is
///      ABI-decoded from its return data. `phase` is the factory's GraduationPhase enum (uint8 on the wire).
interface IPonsV2LaunchFactory {
    struct LaunchedToken {
        address token;
        address curve;
        address deployer;
        address creatorFeeRecipient;
        address pairToken;
        uint256 graduationThreshold;
        uint24 poolFee;
        int24 tickSpacing;
        uint16 creatorTaxBps;
        bool buybackEnabled;
        uint8 phase;
        uint256 sweptQuote;
        uint256 sweptTokens;
        uint256 sweptAt;
        bool exists;
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory);
}

/// @notice The per-launch bonding curve reads LaunchRegistry relies on.
interface IPonsV2BondingCurve {
    function token() external view returns (address);
    function factory() external view returns (address);
    /// @dev Set once by the factory inside the launch transaction (block.timestamp of the launch).
    function launchedAt() external view returns (uint256);
}
