// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IRewardNotifiable} from "./interfaces/IRewardNotifiable.sol";

/// @title SableStaking
/// @notice Stake $SABLE, earn sats pro-rata to stake through a reward-per-token accumulator. No lockup
///         multipliers and no promised rate: rewards are whatever sats arrive (from SableFeeRouter).
///         Unstaking is two-step: `requestUnstake` stops the amount earning immediately and starts a
///         fixed cooldown ([DEFAULT] 7 days, risk.ts `token.unstakeCooldownSec`); `withdraw` releases it after.
/// @dev Rewards are accounted from the sats balance: any sats above `rewardReserve` are distributed to current
///      stakers on the next `notifyReward` (called by the fee router, and internally before every stake change
///      and claim). While nothing is staked, arriving sats wait and go to the stakers present at the next
///      notification. Rounding is always down; the rounding dust stays in the contract.
contract SableStaking is ReentrancyGuard, IRewardNotifiable {
    using SafeERC20 for IERC20;

    uint256 public constant PRECISION = 1e36;
    uint64 public constant UNSTAKE_COOLDOWN = 7 days;

    IERC20 public immutable stakeToken; // $SABLE
    IERC20 public immutable rewardToken; // sats

    uint256 public totalStaked;
    mapping(address => uint256) public stakedOf;

    uint256 public rewardPerTokenStored; // scaled by PRECISION
    mapping(address => uint256) public rewardPerTokenPaid;
    mapping(address => uint256) public rewards; // accrued, unclaimed sats

    /// Sats owed to stakers (accrued or claimable) plus rounding dust; balance above this is new reward.
    uint256 public rewardReserve;

    struct Unstake {
        uint256 amount;
        uint64 unlockAt;
    }

    mapping(address => Unstake) public pendingUnstake;
    uint256 public totalPendingUnstake;

    event Staked(address indexed account, uint256 amount);
    event UnstakeRequested(address indexed account, uint256 amount, uint256 pendingTotal, uint64 unlockAt);
    event Withdrawn(address indexed account, uint256 amount);
    event RewardAdded(uint256 amount, uint256 rewardPerToken);
    event RewardClaimed(address indexed account, address indexed to, uint256 amount);

    error ZeroAddress();
    error SameToken();
    error ZeroAmount();
    error InsufficientStake(uint256 requested, uint256 staked);
    error NothingPending();
    error CooldownActive(uint64 unlockAt);
    error NothingToClaim();

    constructor(IERC20 stakeToken_, IERC20 rewardToken_) {
        if (address(stakeToken_) == address(0) || address(rewardToken_) == address(0)) revert ZeroAddress();
        if (address(stakeToken_) == address(rewardToken_)) revert SameToken();
        stakeToken = stakeToken_;
        rewardToken = rewardToken_;
    }

    // ------------------------------------------------------------------ rewards
    /// @inheritdoc IRewardNotifiable
    function notifyReward() external nonReentrant returns (uint256 added) {
        return _notify();
    }

    function claim(address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        _notify();
        _checkpoint(msg.sender);
        amount = rewards[msg.sender];
        if (amount == 0) revert NothingToClaim();
        rewards[msg.sender] = 0;
        rewardReserve -= amount;
        rewardToken.safeTransfer(to, amount);
        emit RewardClaimed(msg.sender, to, amount);
    }

    // ------------------------------------------------------------------ staking
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _notify();
        _checkpoint(msg.sender);
        stakedOf[msg.sender] += amount;
        totalStaked += amount;
        stakeToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Staked(msg.sender, amount);
    }

    /// @notice Stop `amount` earning now; it can be withdrawn after the cooldown. A further request adds to the
    ///         pending amount and restarts the cooldown for the whole pending amount.
    function requestUnstake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 s = stakedOf[msg.sender];
        if (amount > s) revert InsufficientStake(amount, s);
        _notify();
        _checkpoint(msg.sender);
        stakedOf[msg.sender] = s - amount;
        totalStaked -= amount;
        Unstake storage u = pendingUnstake[msg.sender];
        u.amount += amount;
        u.unlockAt = uint64(block.timestamp) + UNSTAKE_COOLDOWN;
        totalPendingUnstake += amount;
        emit UnstakeRequested(msg.sender, amount, u.amount, u.unlockAt);
    }

    function withdraw() external nonReentrant returns (uint256 amount) {
        Unstake memory u = pendingUnstake[msg.sender];
        if (u.amount == 0) revert NothingPending();
        if (block.timestamp < u.unlockAt) revert CooldownActive(u.unlockAt);
        delete pendingUnstake[msg.sender];
        totalPendingUnstake -= u.amount;
        amount = u.amount;
        stakeToken.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------ views
    /// Sats claimable by `account` (excluding sats that arrived but are not yet notified).
    function earned(address account) public view returns (uint256) {
        return rewards[account]
            + Math.mulDiv(stakedOf[account], rewardPerTokenStored - rewardPerTokenPaid[account], PRECISION);
    }

    /// Sats held above `rewardReserve`: distributed at the next notification if anything is staked.
    function unnotifiedRewards() external view returns (uint256) {
        return rewardToken.balanceOf(address(this)) - rewardReserve;
    }

    // ------------------------------------------------------------------ internals
    function _notify() private returns (uint256 added) {
        uint256 t = totalStaked;
        if (t == 0) return 0;
        uint256 fresh = rewardToken.balanceOf(address(this)) - rewardReserve;
        if (fresh == 0) return 0;
        uint256 delta = Math.mulDiv(fresh, PRECISION, t);
        if (delta == 0) return 0;
        rewardPerTokenStored += delta;
        rewardReserve += fresh;
        added = fresh;
        emit RewardAdded(fresh, rewardPerTokenStored);
    }

    function _checkpoint(address account) private {
        rewards[account] = earned(account);
        rewardPerTokenPaid[account] = rewardPerTokenStored;
    }
}
