// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";

/// @title SableToken ($SABLE)
/// @notice Plain ERC-20 with burn. The whole supply is minted once, in the constructor, to `recipient`.
///         There is no mint function, no owner, no transfer tax, no blacklist and no trading switch.
contract SableToken is ERC20, ERC20Burnable {
    error ZeroRecipient();
    error ZeroSupply();

    constructor(string memory name_, string memory symbol_, uint256 totalSupply_, address recipient)
        ERC20(name_, symbol_)
    {
        if (recipient == address(0)) revert ZeroRecipient();
        if (totalSupply_ == 0) revert ZeroSupply();
        _mint(recipient, totalSupply_);
    }
}
