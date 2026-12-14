// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";

/// @notice Shared parameter fixtures for perps tests. Feed addresses are test deployments only.
abstract contract PerpsFixtures is Test {
    function btcParams() internal pure returns (ISableRiskConfig.MarketParams memory p) {
        p.feeBps = 6;
        p.maxLeverageX = 20;
        p.mmrBps = 100;
        p.maxDeviationBps = 100;
        p.maxMoveBps = 1000;
        p.maxCloseStalenessSec = 3600;
        p.heartbeatSec = 3600;
        p.btcHeartbeatSec = 3600;
        p.graceSec = 300;
        p.gapBandBps = 500;
        p.skewScale = 1e24;
        p.oiCapLong = 1e26;
        p.oiCapShort = 1e26;
        p.minSize = 1e18;
        p.perBlockNotionalCapSats = 1e12;
    }

    function stockParams() internal pure returns (ISableRiskConfig.MarketParams memory p) {
        p = btcParams();
        p.feeBps = 10;
        p.maxLeverageX = 5;
        p.mmrBps = 500;
        p.maxDeviationBps = 150;
        p.maxMoveBps = 2000;
        p.heartbeatSec = 86_400;
        p.gapBandBps = 300;
        p.maxCloseStalenessSec = 6 * 3600;
    }

    function inverseCfg(address primary, address secondary)
        internal
        pure
        returns (ISableRiskConfig.OracleConfig memory c)
    {
        c.kind = ISableRiskConfig.MarketKind.Inverse;
        c.primaryFeed = primary;
        c.secondaryFeed = secondary;
    }

    function linearCfg(address stock, address stock2, address btc, address btc2, address token, uint256 cal)
        internal
        pure
        returns (ISableRiskConfig.OracleConfig memory c)
    {
        c.kind = ISableRiskConfig.MarketKind.Linear;
        c.primaryFeed = stock;
        c.secondaryFeed = stock2;
        c.btcFeed = btc;
        c.btcSecondaryFeed = btc2;
        c.stockToken = token;
        c.multiplierMode = token == address(0)
            ? ISableRiskConfig.MultiplierMode.None
            : ISableRiskConfig.MultiplierMode.Multiply;
        c.calendarId = cal;
    }
}
