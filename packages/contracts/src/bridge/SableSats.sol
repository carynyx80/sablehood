// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title SableSats
/// @notice ERC-20 claim on bridged bitcoin, 0 decimals: one unit is one satoshi. Only the immutable
///         bridge can mint (against a proven Bitcoin deposit) or burn (on a withdrawal request).
///         The token has no owner, no pause and no blacklist.
contract SableSats is ERC20 {
    address public immutable BRIDGE;

    error OnlyBridge();
    error ZeroBridge();

    /// @param name_ token name (from brand config, default "Sable Sats")
    /// @param symbol_ token symbol (from brand config, default "sbSATS")
    /// @param bridge the SableBridge address (precomputed by the deploy script; the bridge checks it)
    constructor(string memory name_, string memory symbol_, address bridge) ERC20(name_, symbol_) {
        if (bridge == address(0)) revert ZeroBridge();
        BRIDGE = bridge;
    }

    modifier onlyBridge() {
        if (msg.sender != BRIDGE) revert OnlyBridge();
        _;
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function mint(address to, uint256 amount) external onlyBridge {
        _mint(to, amount);
    }

    /// @notice Burn `amount` from `from`; the bridge calls this only for `from == msg.sender` of a
    ///         withdrawal request.
    function burn(address from, uint256 amount) external onlyBridge {
        _burn(from, amount);
    }
}
