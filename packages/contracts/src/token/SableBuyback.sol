// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ISwapRoute} from "./interfaces/ISwapRoute.sol";
import {ITwapSource} from "./interfaces/ITwapSource.sol";

/// @title SableBuyback
/// @notice Swaps held sats for $SABLE through a governor-set route and burns everything bought.
///         `buyback()` is callable by anyone, at most once per hour, for at most `maxAmountPerCall` sats.
///         `minOut` = TWAP quote × (10,000 − slippageBps) / 10,000, slippage bounded [10, 1,000] bps
///         ([DEFAULT] 200 = 2%, risk.ts `token.buybackMaxSlippageBps`). With no route or no TWAP source set,
///         sats are held and the call emits `BuybackSkipped` with the reason.
contract SableBuyback is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant BPS = 10_000;
    uint16 public constant MIN_SLIPPAGE_BPS = 10;
    uint16 public constant MAX_SLIPPAGE_BPS = 1_000;
    uint64 public constant MIN_INTERVAL = 1 hours;

    /// Reasons for BuybackSkipped.
    uint8 public constant SKIP_NO_ROUTE = 1;
    uint8 public constant SKIP_NO_TWAP = 2;
    uint8 public constant SKIP_NO_BALANCE = 3;

    IERC20 public immutable sats;
    ERC20Burnable public immutable sable;
    address public immutable governor;

    ISwapRoute public route;
    ITwapSource public twap;
    uint16 public slippageBps;
    uint256 public maxAmountPerCall;
    uint64 public lastBuybackAt;

    uint256 public totalSatsSpent;
    uint256 public totalSableBurned;

    event RouteSet(address route);
    event TwapSourceSet(address twap);
    event SlippageSet(uint16 bps);
    event MaxAmountPerCallSet(uint256 amount);
    event BuybackExecuted(address indexed caller, uint256 satsIn, uint256 twapOut, uint256 minOut, uint256 sableBurned);
    event BuybackSkipped(address indexed caller, uint8 reason);

    error ZeroAddress();
    error SameToken();
    error NotGovernor();
    error SlippageOutOfBounds(uint16 bps);
    error ZeroAmount();
    error TooSoon(uint64 nextAllowedAt);
    error ZeroQuote();
    error InsufficientOutput(uint256 received, uint256 minOut);
    error RouteDidNotPullExactly(uint256 pulled, uint256 amountIn);

    modifier onlyGovernor() {
        if (msg.sender != governor) revert NotGovernor();
        _;
    }

    constructor(IERC20 sats_, ERC20Burnable sable_, address governor_, uint16 slippageBps_, uint256 maxAmountPerCall_) {
        if (address(sats_) == address(0) || address(sable_) == address(0) || governor_ == address(0)) {
            revert ZeroAddress();
        }
        if (address(sats_) == address(sable_)) revert SameToken();
        sats = sats_;
        sable = sable_;
        governor = governor_;
        _setSlippage(slippageBps_);
        _setMaxAmount(maxAmountPerCall_);
    }

    // ------------------------------------------------------------------ governor setters
    /// @param route_ may be zero to stop buybacks (sats are then held).
    function setRoute(ISwapRoute route_) external onlyGovernor {
        route = route_;
        emit RouteSet(address(route_));
    }

    /// @param twap_ may be zero to stop buybacks (sats are then held).
    function setTwapSource(ITwapSource twap_) external onlyGovernor {
        twap = twap_;
        emit TwapSourceSet(address(twap_));
    }

    function setSlippageBps(uint16 bps) external onlyGovernor {
        _setSlippage(bps);
    }

    function setMaxAmountPerCall(uint256 amount) external onlyGovernor {
        _setMaxAmount(amount);
    }

    // ------------------------------------------------------------------ buyback
    /// @return burned $SABLE burned (0 if skipped).
    function buyback() external nonReentrant returns (uint256 burned) {
        uint64 next = lastBuybackAt == 0 ? 0 : lastBuybackAt + MIN_INTERVAL;
        if (block.timestamp < next) revert TooSoon(next);

        ISwapRoute r = route;
        ITwapSource tw = twap;
        if (address(r) == address(0)) {
            emit BuybackSkipped(msg.sender, SKIP_NO_ROUTE);
            return 0;
        }
        if (address(tw) == address(0)) {
            emit BuybackSkipped(msg.sender, SKIP_NO_TWAP);
            return 0;
        }
        uint256 amountIn = sats.balanceOf(address(this));
        if (amountIn > maxAmountPerCall) amountIn = maxAmountPerCall;
        if (amountIn == 0) {
            emit BuybackSkipped(msg.sender, SKIP_NO_BALANCE);
            return 0;
        }

        uint256 quoted = tw.consult(address(sats), address(sable), amountIn);
        uint256 minOut = (quoted * (BPS - slippageBps)) / BPS;
        if (minOut == 0) revert ZeroQuote();

        lastBuybackAt = uint64(block.timestamp);

        uint256 satsBefore = sats.balanceOf(address(this));
        uint256 sableBefore = sable.balanceOf(address(this));
        sats.forceApprove(address(r), amountIn);
        r.swap(address(sats), address(sable), amountIn, minOut, address(this));
        sats.forceApprove(address(r), 0);
        uint256 pulled = satsBefore - sats.balanceOf(address(this));
        if (pulled != amountIn) revert RouteDidNotPullExactly(pulled, amountIn);
        burned = sable.balanceOf(address(this)) - sableBefore;
        if (burned < minOut) revert InsufficientOutput(burned, minOut);

        sable.burn(burned);
        totalSatsSpent += amountIn;
        totalSableBurned += burned;
        emit BuybackExecuted(msg.sender, amountIn, quoted, minOut, burned);
    }

    /// Earliest timestamp of the next allowed buyback.
    function nextBuybackAt() external view returns (uint64) {
        return lastBuybackAt == 0 ? 0 : lastBuybackAt + MIN_INTERVAL;
    }

    // ------------------------------------------------------------------ internals
    function _setSlippage(uint16 bps) private {
        if (bps < MIN_SLIPPAGE_BPS || bps > MAX_SLIPPAGE_BPS) revert SlippageOutOfBounds(bps);
        slippageBps = bps;
        emit SlippageSet(bps);
    }

    function _setMaxAmount(uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        maxAmountPerCall = amount;
        emit MaxAmountPerCallSet(amount);
    }
}
