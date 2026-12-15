// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ISableRiskConfig} from "./interfaces/ISableRiskConfig.sol";

/// @title SableRiskConfig
/// @notice Every [DEFAULT] perps/pool/oracle risk parameter (packages/config/src/risk.ts) with hard on-chain
///         bounds. Only the immutable governor (SableGovernor: multisig + guardian WOTS+ + timelock) can change a
///         value, and only inside the bounds below; every change emits the old and the new value.
/// @dev Bounds are constants and cannot be changed by anyone. Fee split constants are fixed (60/10/30).
contract SableRiskConfig is ISableRiskConfig {
    // ---------------------------------------------------------------- bounds (mirrors risk.ts min/max)
    uint256 internal constant HOUR = 3600;
    uint256 internal constant DAY = 24 * HOUR;

    uint256 public constant MIN_FEE_BPS = 0;
    uint256 public constant MAX_FEE_BPS = 100;
    uint256 public constant MIN_SKEW_FEE_CAP_BPS = 0;
    uint256 public constant MAX_SKEW_FEE_CAP_BPS = 100;
    uint256 public constant MIN_LEVERAGE_X = 1;
    uint256 public constant MAX_LEVERAGE_X = 50;
    uint256 public constant MIN_MMR_BPS = 50;
    uint256 public constant MAX_MMR_BPS = 5000;
    uint256 public constant MIN_PROFIT_MULTIPLE = 1;
    uint256 public constant MAX_PROFIT_MULTIPLE = 20;
    uint256 public constant MIN_UTILISATION_BPS = 1000;
    uint256 public constant MAX_UTILISATION_BPS = 9000;
    uint256 public constant MIN_LIQ_FEE_BPS = 0;
    uint256 public constant MAX_LIQ_FEE_BPS = 500;
    uint256 public constant MIN_LP_COOLDOWN = 1 * HOUR;
    uint256 public constant MAX_LP_COOLDOWN = 14 * DAY;
    uint256 public constant MIN_EXECUTION_DELAY = 10;
    uint256 public constant MAX_EXECUTION_DELAY = 3600;
    uint256 public constant MIN_RATE_1E18 = 0;
    uint256 public constant MAX_RATE_1E18 = 1e12;
    uint256 public constant MIN_SEQUENCER_GRACE = 60;
    uint256 public constant MAX_SEQUENCER_GRACE = 24 * HOUR;
    uint256 public constant MIN_DEVIATION_BPS = 10;
    uint256 public constant MAX_DEVIATION_BPS = 1000;
    uint256 public constant MIN_MOVE_BPS = 100;
    uint256 public constant MAX_MOVE_BPS = 5000;
    uint256 public constant MIN_CLOSE_STALENESS = 60;
    uint256 public constant MAX_CLOSE_STALENESS = 24 * HOUR;
    // Heartbeats/grace/gap band are not [DEFAULT]s in risk.ts (they come from V13/V15 feed data); these
    // bounds only stop absurd values.
    uint256 public constant MIN_HEARTBEAT = 60;
    uint256 public constant MAX_HEARTBEAT = 7 * DAY;
    uint256 public constant MAX_GRACE = 1 * DAY;
    uint256 public constant MIN_GAP_BAND_BPS = 10;
    uint256 public constant MAX_GAP_BAND_BPS = 5000;

    // ---------------------------------------------------------------- fixed constants
    uint256 public constant FEE_SPLIT_LP_BPS = 6000; // [DEFAULT] stays in the pool
    uint256 public constant FEE_SPLIT_INSURANCE_BPS = 1000; // [DEFAULT] pool insurance tranche
    uint256 public constant FEE_SPLIT_PROTOCOL_BPS = 3000; // [DEFAULT] -> FeeCollector
    uint256 public constant GAP_FRESH_ROUNDS = 2; // [DEFAULT] risk.ts oracle.gapFreshRounds

    address public immutable override governor;

    mapping(GlobalParam => uint256) internal _global;
    MarketParams[] internal _params;
    OracleConfig[] internal _oracle;
    bytes32[] internal _names;
    mapping(bytes32 => uint256) internal _idPlusOne;
    mapping(uint256 => bool) internal _closeOnly;

    modifier onlyGovernor() {
        if (msg.sender != governor) revert NotGovernor();
        _;
    }

    constructor(address governor_) {
        if (governor_ == address(0)) revert ZeroAddress();
        governor = governor_;
        // [DEFAULT] values from packages/config/src/risk.ts (perps + oracle sections).
        _global[GlobalParam.SkewFeeCapBps] = 20;
        _global[GlobalParam.MaxProfitMultiple] = 9;
        _global[GlobalParam.MaxUtilisationBps] = 8000;
        _global[GlobalParam.LiqFeeBps] = 50;
        _global[GlobalParam.LpCooldownSec] = 48 * HOUR;
        _global[GlobalParam.MaxExecutionDelaySec] = 120;
        _global[GlobalParam.FundingK] = 1e9;
        _global[GlobalParam.FundingMaxRate] = 3e9;
        _global[GlobalParam.BorrowRateAtFullUtil] = 1e9;
        _global[GlobalParam.SequencerGraceSec] = 1 * HOUR;
    }

    // ---------------------------------------------------------------- views

    function marketCount() external view returns (uint256) {
        return _params.length;
    }

    function marketName(uint256 marketId) external view returns (bytes32) {
        _check(marketId);
        return _names[marketId];
    }

    function marketIdOf(bytes32 name) external view returns (uint256) {
        uint256 v = _idPlusOne[name];
        if (v == 0) revert UnknownMarket(type(uint256).max);
        return v - 1;
    }

    function marketParams(uint256 marketId) external view returns (MarketParams memory) {
        _check(marketId);
        return _params[marketId];
    }

    function oracleConfig(uint256 marketId) external view returns (OracleConfig memory) {
        _check(marketId);
        return _oracle[marketId];
    }

    function isInverse(uint256 marketId) external view returns (bool) {
        _check(marketId);
        return _oracle[marketId].kind == MarketKind.Inverse;
    }

    function isCloseOnly(uint256 marketId) external view returns (bool) {
        _check(marketId);
        return _closeOnly[marketId];
    }

    function globalParam(GlobalParam p) external view returns (uint256) {
        return _global[p];
    }

    function skewFeeCapBps() external view returns (uint256) {
        return _global[GlobalParam.SkewFeeCapBps];
    }

    function maxProfitMultiple() external view returns (uint256) {
        return _global[GlobalParam.MaxProfitMultiple];
    }

    function maxUtilisationBps() external view returns (uint256) {
        return _global[GlobalParam.MaxUtilisationBps];
    }

    function liqFeeBps() external view returns (uint256) {
        return _global[GlobalParam.LiqFeeBps];
    }

    function lpCooldownSec() external view returns (uint256) {
        return _global[GlobalParam.LpCooldownSec];
    }

    function maxExecutionDelaySec() external view returns (uint256) {
        return _global[GlobalParam.MaxExecutionDelaySec];
    }

    function fundingK() external view returns (uint256) {
        return _global[GlobalParam.FundingK];
    }

    function fundingMaxRate() external view returns (uint256) {
        return _global[GlobalParam.FundingMaxRate];
    }

    function borrowRateAtFullUtil() external view returns (uint256) {
        return _global[GlobalParam.BorrowRateAtFullUtil];
    }

    function sequencerGraceSec() external view returns (uint256) {
        return _global[GlobalParam.SequencerGraceSec];
    }

    function feeSplitBps() external pure returns (uint256 lp, uint256 insurance, uint256 protocol) {
        return (FEE_SPLIT_LP_BPS, FEE_SPLIT_INSURANCE_BPS, FEE_SPLIT_PROTOCOL_BPS);
    }

    function gapFreshRounds() external pure returns (uint256) {
        return GAP_FRESH_ROUNDS;
    }

    /// @notice Hard bounds of a global parameter.
    function globalBounds(GlobalParam p) public pure returns (uint256 min, uint256 max) {
        if (p == GlobalParam.SkewFeeCapBps) return (MIN_SKEW_FEE_CAP_BPS, MAX_SKEW_FEE_CAP_BPS);
        if (p == GlobalParam.MaxProfitMultiple) return (MIN_PROFIT_MULTIPLE, MAX_PROFIT_MULTIPLE);
        if (p == GlobalParam.MaxUtilisationBps) return (MIN_UTILISATION_BPS, MAX_UTILISATION_BPS);
        if (p == GlobalParam.LiqFeeBps) return (MIN_LIQ_FEE_BPS, MAX_LIQ_FEE_BPS);
        if (p == GlobalParam.LpCooldownSec) return (MIN_LP_COOLDOWN, MAX_LP_COOLDOWN);
        if (p == GlobalParam.MaxExecutionDelaySec) return (MIN_EXECUTION_DELAY, MAX_EXECUTION_DELAY);
        if (p == GlobalParam.SequencerGraceSec) return (MIN_SEQUENCER_GRACE, MAX_SEQUENCER_GRACE);
        // FundingK, FundingMaxRate, BorrowRateAtFullUtil
        return (MIN_RATE_1E18, MAX_RATE_1E18);
    }

    // ---------------------------------------------------------------- governor setters

    function addMarket(bytes32 name, MarketParams calldata params, OracleConfig calldata oracle)
        external
        onlyGovernor
        returns (uint256 marketId)
    {
        if (name == bytes32(0)) revert InvalidOracleConfig();
        if (_idPlusOne[name] != 0) revert DuplicateMarket(name);
        _validateParams(params);
        _validateOracle(oracle);
        marketId = _params.length;
        _params.push(params);
        _oracle.push(oracle);
        _names.push(name);
        _idPlusOne[name] = marketId + 1;
        emit MarketAdded(marketId, name, params, oracle);
    }

    function setMarketParams(uint256 marketId, MarketParams calldata params) external onlyGovernor {
        _check(marketId);
        _validateParams(params);
        MarketParams memory old = _params[marketId];
        _params[marketId] = params;
        emit MarketParamsUpdated(marketId, old, params);
    }

    function setOracleConfig(uint256 marketId, OracleConfig calldata oracle) external onlyGovernor {
        _check(marketId);
        _validateOracle(oracle);
        OracleConfig memory old = _oracle[marketId];
        if (old.kind != oracle.kind) revert KindImmutable();
        _oracle[marketId] = oracle;
        emit OracleConfigUpdated(marketId, old, oracle);
    }

    function setCloseOnly(uint256 marketId, bool closeOnly) external onlyGovernor {
        _check(marketId);
        bool old = _closeOnly[marketId];
        _closeOnly[marketId] = closeOnly;
        emit CloseOnlySet(marketId, old, closeOnly);
    }

    function setGlobalParam(GlobalParam p, uint256 value) external onlyGovernor {
        (uint256 lo, uint256 hi) = globalBounds(p);
        if (value < lo || value > hi) revert OutOfBounds(_globalName(p), value, lo, hi);
        uint256 old = _global[p];
        _global[p] = value;
        emit GlobalParamUpdated(p, old, value);
    }

    // ---------------------------------------------------------------- internals

    function _check(uint256 marketId) internal view {
        if (marketId >= _params.length) revert UnknownMarket(marketId);
    }

    function _bound(bytes32 field, uint256 v, uint256 lo, uint256 hi) internal pure {
        if (v < lo || v > hi) revert OutOfBounds(field, v, lo, hi);
    }

    function _validateParams(MarketParams calldata p) internal pure {
        _bound("feeBps", p.feeBps, MIN_FEE_BPS, MAX_FEE_BPS);
        _bound("maxLeverageX", p.maxLeverageX, MIN_LEVERAGE_X, MAX_LEVERAGE_X);
        _bound("mmrBps", p.mmrBps, MIN_MMR_BPS, MAX_MMR_BPS);
        _bound("maxDeviationBps", p.maxDeviationBps, MIN_DEVIATION_BPS, MAX_DEVIATION_BPS);
        _bound("maxMoveBps", p.maxMoveBps, MIN_MOVE_BPS, MAX_MOVE_BPS);
        _bound("maxCloseStalenessSec", p.maxCloseStalenessSec, MIN_CLOSE_STALENESS, MAX_CLOSE_STALENESS);
        _bound("heartbeatSec", p.heartbeatSec, MIN_HEARTBEAT, MAX_HEARTBEAT);
        _bound("btcHeartbeatSec", p.btcHeartbeatSec, MIN_HEARTBEAT, MAX_HEARTBEAT);
        _bound("graceSec", p.graceSec, 0, MAX_GRACE);
        _bound("gapBandBps", p.gapBandBps, MIN_GAP_BAND_BPS, MAX_GAP_BAND_BPS);
        _bound("skewScale", p.skewScale, 1, type(uint96).max);
        _bound("oiCapLong", p.oiCapLong, 0, type(uint96).max);
        _bound("oiCapShort", p.oiCapShort, 0, type(uint96).max);
        _bound("minSize", p.minSize, 1, type(uint96).max);
        _bound("perBlockNotionalCapSats", p.perBlockNotionalCapSats, 1, type(uint96).max);
        // Initial margin must exceed maintenance + close fee, so a freshly opened max-leverage position is
        // never immediately liquidatable, and the liquidation-price formula stays defined (m < 10,000).
        if (p.maxLeverageX * (p.mmrBps + p.feeBps) >= 10_000) revert InconsistentParams();
    }

    function _validateOracle(OracleConfig calldata o) internal pure {
        if (o.primaryFeed == address(0)) revert InvalidOracleConfig();
        if (o.kind == MarketKind.Linear) {
            if (o.btcFeed == address(0)) revert InvalidOracleConfig();
            if (o.stockToken == address(0) && o.multiplierMode != MultiplierMode.None) revert InvalidOracleConfig();
        } else {
            if (o.btcFeed != address(0) || o.btcSecondaryFeed != address(0) || o.stockToken != address(0)) {
                revert InvalidOracleConfig();
            }
            if (o.multiplierMode != MultiplierMode.None) revert InvalidOracleConfig();
        }
    }

    function _globalName(GlobalParam p) internal pure returns (bytes32) {
        if (p == GlobalParam.SkewFeeCapBps) return "skewFeeCapBps";
        if (p == GlobalParam.MaxProfitMultiple) return "maxProfitMultiple";
        if (p == GlobalParam.MaxUtilisationBps) return "maxUtilisationBps";
        if (p == GlobalParam.LiqFeeBps) return "liqFeeBps";
        if (p == GlobalParam.LpCooldownSec) return "lpCooldownSec";
        if (p == GlobalParam.MaxExecutionDelaySec) return "maxExecutionDelaySec";
        if (p == GlobalParam.FundingK) return "fundingK";
        if (p == GlobalParam.FundingMaxRate) return "fundingMaxRate";
        if (p == GlobalParam.BorrowRateAtFullUtil) return "borrowRateAtFullUtil";
        return "sequencerGraceSec";
    }
}
