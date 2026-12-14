// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Minimal adapter a governor-set route implements to swap `tokenIn` for `tokenOut`.
/// The caller approves `amountIn` of `tokenIn` to the route before calling. The route must pull exactly
/// `amountIn`, deliver at least `minOut` of `tokenOut` to `recipient` (or revert) and return the amount delivered.
interface ISwapRoute {
    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, address recipient)
        external
        returns (uint256 amountOut);
}
