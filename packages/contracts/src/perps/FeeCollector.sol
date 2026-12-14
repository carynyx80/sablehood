// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title FeeCollector
/// @notice Holds the protocol share of perps trading fees in sats. The split itself is applied by SablePerps
///         with the fixed constants of SableRiskConfig ([DEFAULT] 60% LP stays in SablePool, 10% pool insurance
///         tranche, 30% protocol -> this contract). Anyone may call `release()`, which sends the whole balance to
///         `recipient`; only the governor can change the recipient. The core never knows what the recipient is.
contract FeeCollector is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable sats;
    address public immutable governor;
    address public recipient;

    event Released(address indexed recipient, uint256 amount);
    event RecipientUpdated(address indexed oldRecipient, address indexed newRecipient);

    error NotGovernor();
    error ZeroAddress();
    error NothingToRelease();

    constructor(IERC20 sats_, address governor_, address recipient_) {
        if (address(sats_) == address(0) || governor_ == address(0) || recipient_ == address(0)) {
            revert ZeroAddress();
        }
        sats = sats_;
        governor = governor_;
        recipient = recipient_;
        emit RecipientUpdated(address(0), recipient_);
    }

    function release() external nonReentrant returns (uint256 amount) {
        amount = sats.balanceOf(address(this));
        if (amount == 0) revert NothingToRelease();
        address to = recipient;
        sats.safeTransfer(to, amount);
        emit Released(to, amount);
    }

    function setRecipient(address newRecipient) external {
        if (msg.sender != governor) revert NotGovernor();
        if (newRecipient == address(0)) revert ZeroAddress();
        address old = recipient;
        recipient = newRecipient;
        emit RecipientUpdated(old, newRecipient);
    }
}
