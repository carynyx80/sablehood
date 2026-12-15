// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PerpsMath} from "./PerpsMath.sol";

/// @title SablePerpsEntry
/// @notice Average entry price on a position increase (docs/perps-integration.md 6.2). Internal library: it is
///         inlined into SablePerps (no DELEGATECALL).
/// @dev Both formulas keep the position's unrealised pnl at any mark exactly equal to the sum of the two parts
///      before rounding:
///        linear:  e' = (s0*e0 + d*p) / (s0 + d)                (size-weighted mean)
///        inverse: e' = (s0 + d) * e0 * p / (s0*p + d*e0)      (harmonic mean, the 1/price accumulator)
///      Rounding is against the trader: Ceil for longs (a higher entry lowers a long's pnl in both market kinds),
///      Floor for shorts. The result lies between e0 and p, so it stays inside the PerpsMath price domain.
library SablePerpsEntry {
    function averageEntry(bool inverse, bool isLong, uint256 s0, uint256 e0, uint256 d, uint256 p)
        internal
        pure
        returns (uint256)
    {
        if (e0 == 0 || p == 0) revert PerpsMath.PerpsMathZeroPrice();
        if (s0 + d == 0) revert PerpsMath.PerpsMathZeroSize();
        Math.Rounding r = isLong ? Math.Rounding.Ceil : Math.Rounding.Floor;
        if (!inverse) return Math.mulDiv(s0 * e0 + d * p, 1, s0 + d, r);
        return Math.mulDiv((s0 + d) * e0, p, s0 * p + d * e0, r);
    }
}
