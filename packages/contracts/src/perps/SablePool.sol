// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ISablePool} from "./interfaces/ISablePool.sol";
import {ISableRiskConfig} from "./interfaces/ISableRiskConfig.sol";
import {IPerpsAggregates} from "./interfaces/IPerpsAggregates.sol";
import {PerpsMath} from "./PerpsMath.sol";

/// @title SablePool
/// @notice LP pool in the sats token; LPs are the counterparty of every trader. Shares ("sLP") are a plain
///         ERC-20. Deposits mint at NAV; withdrawals go through a queue: request (shares escrowed) -> claimable
///         after lpCooldown at the NAV of the claim time, and only up to unreserved assets.
///
/// Accounting buckets (all in sats; the token balance is always >= totalAssets + insuranceAssets):
///   - totalAssets: LP assets (deposits, LP fee share, realised trader losses, funding imbalance, borrow fees,
///     minus paid profits, claimed withdrawals and bad debt not covered by insurance);
///   - insuranceAssets: insurance tranche (insurance fee share and absorbed donations). It only ever leaves
///     to cover bad debt; it is not part of NAV and has no withdrawal path;
///   - reserved: Σ max-payout reserves of open positions; reserved <= maxUtilisation * totalAssets after
///     every reserve (P2), which keeps every capped profit payable (P1).
/// NAV = max(0, totalAssets - Σ_markets Σ_sides clamp(sidePnl, -sideCollateral, sideReserve)) (SPEC 11).
///
/// There is no owner and no admin function (P7): the governor only reaches the bounded lpCooldown and
/// maxUtilisation values in SableRiskConfig. The only privileged caller is the perps contract, set once by
/// the deployer; it can move sats out only as capped trader profit (bounded by released reserve) or as bad-debt
/// cover.
contract SablePool is ERC20, ReentrancyGuard, ISablePool {
    using SafeERC20 for IERC20;

    struct WithdrawalRequest {
        address owner;
        uint256 shares;
        uint256 unlockTime;
    }

    IERC20 internal immutable _asset;
    ISableRiskConfig public immutable riskConfig;
    address public immutable deployer;
    uint8 internal immutable _decimals;

    address public perps;
    uint256 public totalAssets;
    uint256 public insuranceAssets;
    uint256 public reserved;

    WithdrawalRequest[] internal _requests;

    modifier onlyPerps() {
        if (msg.sender != perps || perps == address(0)) revert NotPerps();
        _;
    }

    /// @param sats the sats token (SableSats)
    /// @param riskConfig_ SableRiskConfig (maxUtilisation, lpCooldown)
    /// @param name_ share token name, e.g. from brand config
    /// @param symbol_ share token symbol ("sLP")
    constructor(IERC20 sats, ISableRiskConfig riskConfig_, string memory name_, string memory symbol_)
        ERC20(name_, symbol_)
    {
        if (address(sats) == address(0) || address(riskConfig_) == address(0)) revert ZeroAddress();
        _asset = sats;
        riskConfig = riskConfig_;
        deployer = msg.sender;
        uint8 d = 8;
        try IERC20Metadata(address(sats)).decimals() returns (uint8 v) {
            d = v;
        } catch {}
        _decimals = d;
    }

    /// @notice One-shot wiring of the perps contract (perps and pool reference each other).
    function setPerps(address perps_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (perps != address(0)) revert PerpsAlreadySet();
        if (perps_ == address(0)) revert ZeroAddress();
        perps = perps_;
        emit PerpsSet(perps_);
    }

    // ------------------------------------------------------------------------------------------- views

    function asset() external view returns (address) {
        return address(_asset);
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function freeAssets() public view returns (uint256) {
        return totalAssets > reserved ? totalAssets - reserved : 0;
    }

    /// @notice Largest total reserve allowed by maxUtilisation (P2).
    function maxReservable() public view returns (uint256) {
        return totalAssets * riskConfig.maxUtilisationBps() / PerpsMath.BPS;
    }

    function nav() public view returns (uint256) {
        int256 owedToTraders = unrealisedTraderPnl();
        int256 v = int256(totalAssets) - owedToTraders;
        return v > 0 ? uint256(v) : 0;
    }

    /// @notice Σ capped unrealised trader pnl over all markets and sides (positive = pool owes traders).
    /// @dev A market without a price (0) is valued at its maximum: every side's gains at its full reserve.
    function unrealisedTraderPnl() public view returns (int256 total) {
        if (perps == address(0)) return 0;
        IPerpsAggregates.MarketAggregate[] memory ms = IPerpsAggregates(perps).marketAggregates();
        for (uint256 i = 0; i < ms.length; i++) {
            total += _side(ms[i].inverse, true, ms[i].price, ms[i].longSide);
            total += _side(ms[i].inverse, false, ms[i].price, ms[i].shortSide);
        }
    }

    function _side(bool inverse, bool isLong, uint256 price, IPerpsAggregates.SideAggregate memory s)
        internal
        pure
        returns (int256)
    {
        if (s.totalSize == 0) return 0;
        if (price == 0) return int256(s.reserve);
        int256 p = PerpsMath.sidePnl(inverse, isLong, s.totalSize, s.entryAcc, price);
        return PerpsMath.cappedSidePnl(p, s.collateral, s.reserve);
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        // Floor: depositors never get more than their share (virtual offset of 1 share / 1 sat).
        return Math.mulDiv(assets, totalSupply() + 1, nav() + 1, Math.Rounding.Floor);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        // Floor: withdrawers never get more than their share.
        return Math.mulDiv(shares, nav() + 1, totalSupply() + 1, Math.Rounding.Floor);
    }

    function requestCount() external view returns (uint256) {
        return _requests.length;
    }

    function withdrawalRequest(uint256 id) external view returns (WithdrawalRequest memory) {
        if (id >= _requests.length) revert UnknownRequest();
        return _requests[id];
    }

    // ------------------------------------------------------------------------------------------- LP actions

    function deposit(uint256 assets, address receiver) external nonReentrant returns (uint256 shares) {
        if (assets == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        shares = convertToShares(assets);
        if (shares == 0) revert ZeroAmount();
        _asset.safeTransferFrom(msg.sender, address(this), assets);
        totalAssets += assets;
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    /// @notice Escrows `shares` and starts the cooldown. The payout is priced at claim time.
    function requestWithdrawal(uint256 shares) external nonReentrant returns (uint256 id) {
        if (shares == 0) revert ZeroAmount();
        _transfer(msg.sender, address(this), shares);
        uint256 unlockTime = block.timestamp + riskConfig.lpCooldownSec();
        id = _requests.length;
        _requests.push(WithdrawalRequest({owner: msg.sender, shares: shares, unlockTime: unlockTime}));
        emit WithdrawalRequested(id, msg.sender, shares, unlockTime);
    }

    function cancelWithdrawal(uint256 id) external nonReentrant {
        WithdrawalRequest storage r = _ownedRequest(id);
        uint256 shares = r.shares;
        if (shares == 0) revert NothingClaimable();
        r.shares = 0;
        _transfer(address(this), msg.sender, shares);
        emit WithdrawalCancelled(id, msg.sender, shares);
    }

    /// @notice Claims an unlocked request at the current NAV, paying at most the unreserved assets. If not all
    ///         of it can be paid, the remaining shares stay in the (still unlocked) request.
    function claimWithdrawal(uint256 id) external nonReentrant returns (uint256 assets) {
        WithdrawalRequest storage r = _ownedRequest(id);
        if (block.timestamp < r.unlockTime) revert StillLocked(r.unlockTime);
        uint256 shares = r.shares;
        if (shares == 0) revert NothingClaimable();
        uint256 navNow = nav();
        uint256 supply = totalSupply();
        assets = Math.mulDiv(shares, navNow + 1, supply + 1, Math.Rounding.Floor);
        uint256 free = freeAssets();
        if (assets > free) {
            if (free == 0) revert NothingClaimable();
            assets = free;
            // Ceil: burn at least the shares worth `free` (towards the pool).
            shares = Math.min(shares, Math.mulDiv(free, supply + 1, navNow + 1, Math.Rounding.Ceil));
        }
        if (assets == 0) revert NothingClaimable();
        r.shares -= shares;
        totalAssets -= assets;
        _burn(address(this), shares);
        _asset.safeTransfer(r.owner, assets);
        emit WithdrawalClaimed(id, r.owner, shares, assets);
    }

    /// @notice Moves sats sent to the pool outside the accounting (donations) into the insurance tranche.
    ///         Never changes the share price, so it cannot be used for share-inflation attacks.
    function absorbDonations() external nonReentrant returns (uint256 amount) {
        uint256 bal = _asset.balanceOf(address(this));
        uint256 accounted = totalAssets + insuranceAssets;
        if (bal <= accounted) revert ZeroAmount();
        amount = bal - accounted;
        insuranceAssets += amount;
        emit DonationAbsorbed(amount);
    }

    // ------------------------------------------------------------------------------------------- perps hooks

    /// @notice Reserves the max payout of a position being opened/increased. Enforces P2.
    function reserve(uint256 amount) external onlyPerps {
        uint256 after_ = reserved + amount;
        if (!PerpsMath.withinUtilisation(after_, totalAssets, riskConfig.maxUtilisationBps())) {
            revert UtilisationExceeded(after_, totalAssets);
        }
        reserved = after_;
        emit Reserved(amount, after_);
    }

    /// @notice Releases reserve of a position being closed/decreased/liquidated without profit.
    function release(uint256 amount) external onlyPerps {
        if (amount > reserved) revert ReleaseExceedsReserved();
        reserved -= amount;
        emit Released(amount, reserved);
    }

    /// @notice Releases `releaseAmount` of reserve and pays `profit` (<= releaseAmount) sats to the perps
    ///         contract for a trader's capped realised profit.
    function payProfit(uint256 releaseAmount, uint256 profit) external onlyPerps nonReentrant {
        if (releaseAmount > reserved) revert ReleaseExceedsReserved();
        if (profit > releaseAmount) revert ProfitExceedsRelease();
        if (profit > totalAssets) revert InsufficientAssets();
        reserved -= releaseAmount;
        totalAssets -= profit;
        if (profit > 0) _asset.safeTransfer(msg.sender, profit);
        emit ProfitPaid(releaseAmount, profit);
    }

    /// @notice Books sats the perps contract has already transferred to the pool.
    function recordInflow(InflowKind kind, uint256 toLp, uint256 toInsurance) external onlyPerps {
        if (_asset.balanceOf(address(this)) < totalAssets + insuranceAssets + toLp + toInsurance) {
            revert UnaccountedInflow();
        }
        totalAssets += toLp;
        insuranceAssets += toInsurance;
        emit Inflow(kind, toLp, toInsurance);
    }

    /// @notice Covers realised bad debt: insurance tranche first, then LP assets. Sends what it covers to the
    ///         perps contract and reports any uncovered remainder in the event.
    function coverBadDebt(uint256 amount)
        external
        onlyPerps
        nonReentrant
        returns (uint256 fromInsurance, uint256 fromLp)
    {
        fromInsurance = Math.min(amount, insuranceAssets);
        fromLp = Math.min(amount - fromInsurance, totalAssets);
        insuranceAssets -= fromInsurance;
        totalAssets -= fromLp;
        uint256 paid = fromInsurance + fromLp;
        if (paid > 0) _asset.safeTransfer(msg.sender, paid);
        emit BadDebtCovered(amount, fromInsurance, fromLp, amount - paid);
    }

    // ------------------------------------------------------------------------------------------- internal

    function _ownedRequest(uint256 id) internal view returns (WithdrawalRequest storage r) {
        if (id >= _requests.length) revert UnknownRequest();
        r = _requests[id];
        if (r.owner != msg.sender) revert NotRequestOwner();
    }
}
