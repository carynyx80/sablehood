// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Chainlink-style AggregatorV3 price feed (also the shape of the L2 sequencer uptime feed).
/// @dev Feed addresses are deploy-time inputs (V6/V13/V16/V17); none are hard-coded in this repository.
interface IAggregatorV3 {
    function decimals() external view returns (uint8);

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @notice ERC-8056-style corporate-action multiplier exposed by Stock Tokens (V14/V29), 1e18 = 1.0.
interface IUiMultiplier {
    function uiMultiplier() external view returns (uint256);
}
