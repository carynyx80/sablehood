// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Implemented by SableStaking: account for reward tokens that arrived since the last call.
interface IRewardNotifiable {
    function notifyReward() external returns (uint256 added);
}
