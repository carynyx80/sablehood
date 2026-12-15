// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IRewardNotifiable} from "./interfaces/IRewardNotifiable.sol";

/// @title SableFeeRouter
/// @notice Receives the protocol's sats fee share (it is the FeeCollector recipient). `distribute()` — callable by
///         anyone — splits the whole sats balance between SableStaking (rewards) and SableBuyback.
///         The split is governor-settable within [0, 10,000] bps ([DEFAULT] 5,000 = 50/50).
contract SableFeeRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant BPS = 10_000;
    uint16 public constant MIN_STAKING_BPS = 0;
    uint16 public constant MAX_STAKING_BPS = 10_000;

    IERC20 public immutable sats;
    address public immutable staking;
    address public immutable buyback;
    address public immutable governor;

    uint16 public stakingBps;

    event StakingBpsSet(uint16 bps);
    event Distributed(uint256 total, uint256 toStaking, uint256 toBuyback);

    error ZeroAddress();
    error NotGovernor();
    error BpsOutOfBounds(uint16 bps);
    error NothingToDistribute();

    constructor(IERC20 sats_, address staking_, address buyback_, address governor_, uint16 stakingBps_) {
        if (address(sats_) == address(0) || staking_ == address(0) || buyback_ == address(0) || governor_ == address(0))
        {
            revert ZeroAddress();
        }
        sats = sats_;
        staking = staking_;
        buyback = buyback_;
        governor = governor_;
        _setStakingBps(stakingBps_);
    }

    function setStakingBps(uint16 bps) external {
        if (msg.sender != governor) revert NotGovernor();
        _setStakingBps(bps);
    }

    /// @notice Send `bal * stakingBps / 10,000` to staking (and account it there), the rest to buyback.
    function distribute() external nonReentrant returns (uint256 toStaking, uint256 toBuyback) {
        uint256 bal = sats.balanceOf(address(this));
        if (bal == 0) revert NothingToDistribute();
        toStaking = (bal * stakingBps) / BPS;
        toBuyback = bal - toStaking;
        if (toStaking != 0) {
            sats.safeTransfer(staking, toStaking);
            IRewardNotifiable(staking).notifyReward();
        }
        if (toBuyback != 0) sats.safeTransfer(buyback, toBuyback);
        emit Distributed(bal, toStaking, toBuyback);
    }

    function _setStakingBps(uint16 bps) private {
        if (bps < MIN_STAKING_BPS || bps > MAX_STAKING_BPS) revert BpsOutOfBounds(bps);
        stakingBps = bps;
        emit StakingBpsSet(bps);
    }
}
