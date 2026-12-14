// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPerpsAggregates} from "../../../src/perps/interfaces/IPerpsAggregates.sol";
import {ISablePool} from "../../../src/perps/interfaces/ISablePool.sol";

/// @notice Test-only stand-in for SablePerps: exposes settable aggregates and forwards pool hooks.
contract MockPerps is IPerpsAggregates {
    MarketAggregate[] internal _markets;
    ISablePool public pool;
    IERC20 public sats;

    constructor(ISablePool pool_, IERC20 sats_) {
        pool = pool_;
        sats = sats_;
    }

    function setMarkets(MarketAggregate[] memory ms) external {
        delete _markets;
        for (uint256 i = 0; i < ms.length; i++) {
            _markets.push(ms[i]);
        }
    }

    function marketAggregates() external view returns (MarketAggregate[] memory) {
        return _markets;
    }

    function reserve(uint256 a) external {
        pool.reserve(a);
    }

    function release(uint256 a) external {
        pool.release(a);
    }

    function payProfit(uint256 r, uint256 p) external {
        pool.payProfit(r, p);
    }

    /// @notice Transfers `toLp + toIns` sats it holds to the pool and books them.
    function sendInflow(ISablePool.InflowKind kind, uint256 toLp, uint256 toIns) external {
        require(sats.transfer(address(pool), toLp + toIns), "transfer");
        pool.recordInflow(kind, toLp, toIns);
    }

    function recordOnly(ISablePool.InflowKind kind, uint256 toLp, uint256 toIns) external {
        pool.recordInflow(kind, toLp, toIns);
    }

    function coverBadDebt(uint256 a) external returns (uint256, uint256) {
        return pool.coverBadDebt(a);
    }
}
