// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Per-market price adapter with staleness, divergence, market-hours, sequencer, circuit-breaker,
///         gap-band and corporate-action guards. See docs/perps-integration.md.
interface ISableOracle {
    enum MarketStatus {
        Open, // all actions
        CloseOnly, // no new exposure; closes/decreases allowed (liquidations per `liquidationsAllowed`)
        Frozen // nothing that needs a price: no opens, closes or liquidations
    }

    enum ExecutionCheck {
        Ok, // latest round is strictly after requestTime and within maxExecutionDelay
        NotYetFresh, // wait for a newer round
        Expired // window passed: cancel the order
    }

    struct PriceData {
        uint256 price; // sats*1e18 per token (linear) or USD*1e18 per BTC (inverse); 0 if none ever seen
        uint256 updatedAt; // asset primary feed updatedAt of the round the price comes from
        uint80 roundId; // asset primary feed roundId
        MarketStatus status;
        uint256 reasons; // bitmask of REASON_* constants (SableOracle)
        bool singleSource; // no secondary feed configured: perps must halve OI caps
        bool liquidationsAllowed; // status != Frozen and not (market closed and price stale)
    }

    struct Session {
        uint32 start; // seconds since Monday 00:00 UTC
        uint32 end; // exclusive, <= 7 days
    }

    event PriceAccepted(uint256 indexed marketId, uint80 roundId, uint256 price, uint256 updatedAt);
    event OracleDivergence(
        uint256 indexed marketId, uint256 primaryPrice, uint256 secondaryPrice, uint256 deviationBps
    );
    event OracleDivergenceCleared(uint256 indexed marketId);
    event CircuitBreakerTripped(uint256 indexed marketId, uint256 fromPrice, uint256 toPrice, uint256 moveBps);
    event CircuitBreakerCleared(uint256 indexed marketId, bool byGovernor);
    event GapDetected(uint256 indexed marketId, uint256 lastClose, uint256 openPrice, uint256 moveBps);
    event GapCleared(uint256 indexed marketId);
    event CorporateActionDetected(uint256 indexed marketId, uint256 oldMultiplier, uint256 newMultiplier);
    event CorporateActionConfirmed(uint256 indexed marketId, uint256 multiplier);
    event MarketStatusChanged(
        uint256 indexed marketId, MarketStatus oldStatus, MarketStatus newStatus, uint256 reasons
    );
    event CalendarSet(uint256 indexed calendarId, Session[] sessions);
    event HolidaySet(uint256 indexed calendarId, uint256 indexed day, bool closed);

    error NotGovernor();
    error ZeroAddress();
    error InvalidCalendar();
    error NoPendingAction();

    function getPrice(uint256 marketId) external view returns (PriceData memory);
    function updatePrice(uint256 marketId) external returns (PriceData memory);
    function executionCheck(uint256 marketId, uint256 requestTime)
        external
        view
        returns (ExecutionCheck check, PriceData memory data);
    function isSingleSource(uint256 marketId) external view returns (bool);
    function isSessionOpen(uint256 calendarId, uint256 timestamp) external view returns (bool);
}
