// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice LP pool hooks used by SablePerps (callable only by the perps contract, set once).
interface ISablePool {
    enum InflowKind {
        TradingFees, // LP + insurance shares of open/close/skew fees
        TraderLoss, // realised trader losses (incl. liquidation remainder)
        Funding, // pool's imbalance share of funding + rounding dust
        Borrow, // borrow fees
        Liquidation // liquidation remainder (toPool of PerpsMath.liquidationSplit)
    }

    event Deposit(address indexed caller, address indexed receiver, uint256 assets, uint256 shares);
    event WithdrawalRequested(uint256 indexed id, address indexed owner, uint256 shares, uint256 unlockTime);
    event WithdrawalCancelled(uint256 indexed id, address indexed owner, uint256 shares);
    event WithdrawalClaimed(uint256 indexed id, address indexed owner, uint256 sharesBurned, uint256 assets);
    event PerpsSet(address indexed perps);
    event Reserved(uint256 amount, uint256 reservedAfter);
    event Released(uint256 amount, uint256 reservedAfter);
    event ProfitPaid(uint256 released, uint256 profit);
    event Inflow(InflowKind indexed kind, uint256 toLp, uint256 toInsurance);
    event BadDebtCovered(uint256 requested, uint256 fromInsurance, uint256 fromLp, uint256 uncovered);
    event DonationAbsorbed(uint256 amount);

    error NotPerps();
    error NotDeployer();
    error PerpsAlreadySet();
    error ZeroAddress();
    error ZeroAmount();
    error UtilisationExceeded(uint256 reservedAfter, uint256 assets);
    error ReleaseExceedsReserved();
    error ProfitExceedsRelease();
    error InsufficientAssets();
    error UnaccountedInflow();
    error NotRequestOwner();
    error StillLocked(uint256 unlockTime);
    error NothingClaimable();
    error UnknownRequest();

    // Views
    function asset() external view returns (address);
    function perps() external view returns (address);
    function totalAssets() external view returns (uint256);
    function insuranceAssets() external view returns (uint256);
    function reserved() external view returns (uint256);
    function freeAssets() external view returns (uint256);
    function maxReservable() external view returns (uint256);
    function nav() external view returns (uint256);

    // Perps hooks
    function reserve(uint256 amount) external;
    function release(uint256 amount) external;
    function payProfit(uint256 releaseAmount, uint256 profit) external;
    function recordInflow(InflowKind kind, uint256 toLp, uint256 toInsurance) external;
    function coverBadDebt(uint256 amount) external returns (uint256 fromInsurance, uint256 fromLp);
}
