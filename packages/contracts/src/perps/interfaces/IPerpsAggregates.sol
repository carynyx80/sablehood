// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Implemented by SablePerps. SablePool reads it to value open interest (SPEC 11, sum-of-entry).
interface IPerpsAggregates {
    struct SideAggregate {
        uint256 totalSize; // Σ size (size units)
        uint256 entryAcc; // Σ PerpsMath.entryAcc(inverse, isLong, size, entry) (sats * 1e36)
        uint256 collateral; // Σ collateral (sats)
        uint256 reserve; // Σ max-payout reserve (sats)
    }

    struct MarketAggregate {
        bool inverse;
        uint256 price; // latest accepted oracle price; 0 if none (the pool then assumes maximum gains)
        SideAggregate longSide;
        SideAggregate shortSide;
    }

    function marketAggregates() external view returns (MarketAggregate[] memory);
}
