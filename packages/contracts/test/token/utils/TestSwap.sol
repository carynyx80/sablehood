// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ISwapRoute} from "../../../src/token/interfaces/ISwapRoute.sol";
import {ITwapSource} from "../../../src/token/interfaces/ITwapSource.sol";

/// TEST ONLY. Fixed-rate route paying from its own pre-funded tokenOut balance.
/// mode 0 honest; 1 ignores minOut and underpays by `shortBy`; 2 pulls one less than amountIn.
contract TestRoute is ISwapRoute {
    uint256 public rate; // tokenOut per tokenIn (integer)
    uint8 public mode;
    uint256 public shortBy;

    constructor(uint256 rate_) {
        rate = rate_;
    }

    function setRate(uint256 r) external {
        rate = r;
    }

    function setMode(uint8 m, uint256 s) external {
        mode = m;
        shortBy = s;
    }

    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, address recipient)
        external
        returns (uint256 out)
    {
        uint256 pull = mode == 2 ? amountIn - 1 : amountIn;
        IERC20(tokenIn).transferFrom(msg.sender, address(this), pull);
        out = amountIn * rate;
        if (mode == 1) out -= shortBy;
        else require(out >= minOut, "slippage");
        IERC20(tokenOut).transfer(recipient, out);
    }
}

/// TEST ONLY. Fixed TWAP quote.
contract TestTwap is ITwapSource {
    uint256 public rate;

    constructor(uint256 rate_) {
        rate = rate_;
    }

    function setRate(uint256 r) external {
        rate = r;
    }

    function consult(address, address, uint256 amountIn) external view returns (uint256) {
        return amountIn * rate;
    }
}
