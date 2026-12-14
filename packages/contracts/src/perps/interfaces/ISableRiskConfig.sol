// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Bounded risk parameters for the perps, pool and oracle. Every setter is callable only by the
///         immutable governor and emits old/new values.
interface ISableRiskConfig {
    enum MarketKind {
        Linear, // {TICKER}-BTC: size in stock-token units (1e18), price sats*1e18 per token
        Inverse // BTC-USD: size in USD*1e18, price USD*1e18 per BTC
    }

    /// @notice How the Stock Token's uiMultiplier (1e18 = 1.0) enters the price (V14 decides which applies).
    ///         None: the feed is already per token. Multiply: per-token = feed * m / 1e18.
    ///         Divide: per-token = feed * 1e18 / m.
    enum MultiplierMode {
        None,
        Multiply,
        Divide
    }

    enum GlobalParam {
        SkewFeeCapBps,
        MaxProfitMultiple,
        MaxUtilisationBps,
        LiqFeeBps,
        LpCooldownSec,
        MaxExecutionDelaySec,
        FundingK,
        FundingMaxRate,
        BorrowRateAtFullUtil,
        SequencerGraceSec
    }

    struct MarketParams {
        uint256 feeBps; // open/close fee
        uint256 maxLeverageX; // max initial leverage
        uint256 mmrBps; // maintenance margin ratio
        uint256 maxDeviationBps; // primary vs secondary
        uint256 maxMoveBps; // circuit breaker per update
        uint256 maxCloseStalenessSec; // closes/liquidations allowed this long after the price went stale
        uint256 heartbeatSec; // asset primary feed heartbeat (V13/V6)
        uint256 btcHeartbeatSec; // BTC/USD feed heartbeat used by linear markets
        uint256 graceSec; // added to each heartbeat before "stale"
        uint256 gapBandBps; // session-open gap band (market-hours markets)
        uint256 skewScale; // size units; funding and skew fee scale
        uint256 oiCapLong; // size units
        uint256 oiCapShort; // size units
        uint256 minSize; // size units; anti-dust
        uint256 perBlockNotionalCapSats; // per account per block (anti-manipulation)
    }

    struct OracleConfig {
        MarketKind kind;
        address primaryFeed; // asset/USD (stock/USD for linear, BTC/USD for inverse)
        address secondaryFeed; // optional asset/USD (V17); zero = none
        address btcFeed; // linear only: BTC/USD primary
        address btcSecondaryFeed; // linear only, optional
        address stockToken; // linear only, optional: uiMultiplier source
        MultiplierMode multiplierMode;
        uint256 calendarId; // 0 = trades 24/7; else SableOracle calendar id
    }

    event MarketAdded(uint256 indexed marketId, bytes32 indexed name, MarketParams params, OracleConfig oracle);
    event MarketParamsUpdated(uint256 indexed marketId, MarketParams oldParams, MarketParams newParams);
    event OracleConfigUpdated(uint256 indexed marketId, OracleConfig oldConfig, OracleConfig newConfig);
    event CloseOnlySet(uint256 indexed marketId, bool oldValue, bool newValue);
    event GlobalParamUpdated(GlobalParam indexed param, uint256 oldValue, uint256 newValue);

    error NotGovernor();
    error ZeroAddress();
    error OutOfBounds(bytes32 field, uint256 value, uint256 min, uint256 max);
    error InconsistentParams();
    error InvalidOracleConfig();
    error UnknownMarket(uint256 marketId);
    error DuplicateMarket(bytes32 name);
    error KindImmutable();

    function governor() external view returns (address);
    function marketCount() external view returns (uint256);
    function marketName(uint256 marketId) external view returns (bytes32);
    function marketIdOf(bytes32 name) external view returns (uint256);
    function marketParams(uint256 marketId) external view returns (MarketParams memory);
    function oracleConfig(uint256 marketId) external view returns (OracleConfig memory);
    function isInverse(uint256 marketId) external view returns (bool);
    function isCloseOnly(uint256 marketId) external view returns (bool);
    function globalParam(GlobalParam p) external view returns (uint256);

    function skewFeeCapBps() external view returns (uint256);
    function maxProfitMultiple() external view returns (uint256);
    function maxUtilisationBps() external view returns (uint256);
    function liqFeeBps() external view returns (uint256);
    function lpCooldownSec() external view returns (uint256);
    function maxExecutionDelaySec() external view returns (uint256);
    function fundingK() external view returns (uint256);
    function fundingMaxRate() external view returns (uint256);
    function borrowRateAtFullUtil() external view returns (uint256);
    function sequencerGraceSec() external view returns (uint256);
    function feeSplitBps() external pure returns (uint256 lp, uint256 insurance, uint256 protocol);
    function gapFreshRounds() external pure returns (uint256);

    function addMarket(bytes32 name, MarketParams calldata params, OracleConfig calldata oracle)
        external
        returns (uint256 marketId);
    function setMarketParams(uint256 marketId, MarketParams calldata params) external;
    function setOracleConfig(uint256 marketId, OracleConfig calldata oracle) external;
    function setCloseOnly(uint256 marketId, bool closeOnly) external;
    function setGlobalParam(GlobalParam p, uint256 value) external;
}
