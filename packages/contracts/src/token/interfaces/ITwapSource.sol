// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Time-weighted average price source. Returns how much `tokenOut` `amountIn` of `tokenIn` is worth at the
/// source's TWAP (window and staleness checks are the source's responsibility; it must revert if it has no
/// valid observation).
interface ITwapSource {
    function consult(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256 amountOut);
}
