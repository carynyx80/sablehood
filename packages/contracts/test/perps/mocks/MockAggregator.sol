// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IAggregatorV3} from "../../../src/perps/interfaces/IAggregatorV3.sol";

/// @notice Test-only Chainlink-style feed with fully controllable rounds.
contract MockAggregator is IAggregatorV3 {
    uint8 public decimals;
    uint80 public roundId;
    int256 public answer;
    uint256 public startedAt;
    uint256 public updatedAt;
    uint80 public answeredInRound;
    bool public reverts;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    /// @notice Pushes a new round answered now.
    function push(int256 answer_) external {
        pushAt(answer_, block.timestamp);
    }

    function pushAt(int256 answer_, uint256 updatedAt_) public {
        roundId += 1;
        answer = answer_;
        startedAt = updatedAt_;
        updatedAt = updatedAt_;
        answeredInRound = roundId;
    }

    function setRaw(uint80 roundId_, int256 answer_, uint256 startedAt_, uint256 updatedAt_, uint80 air_) external {
        (roundId, answer, startedAt, updatedAt, answeredInRound) = (roundId_, answer_, startedAt_, updatedAt_, air_);
    }

    function setDecimals(uint8 d) external {
        decimals = d;
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!reverts, "feed down");
        return (roundId, answer, startedAt, updatedAt, answeredInRound);
    }
}

/// @notice Test-only Stock Token exposing uiMultiplier().
contract MockUiToken {
    uint256 public multiplier = 1e18;
    bool public reverts;

    function setMultiplier(uint256 m) external {
        multiplier = m;
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function uiMultiplier() external view returns (uint256) {
        require(!reverts, "no multiplier");
        return multiplier;
    }
}
