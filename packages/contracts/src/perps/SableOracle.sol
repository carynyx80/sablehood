// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ISableOracle} from "./interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "./interfaces/ISableRiskConfig.sol";
import {IAggregatorV3, IUiMultiplier} from "./interfaces/IAggregatorV3.sol";

/// @title SableOracle
/// @notice Per-market price adapter for the perps. Reads Chainlink-style feeds configured in SableRiskConfig,
///         normalises them to the perps fixed-point units and derives a market status:
///         Open / CloseOnly / Frozen with a reason bitmask.
///
/// Price normalisation (all divisions round down; the result must be in [1, 2^96)):
///   Inverse (BTC-USD):  price = a_btc * 1e18 / 10^d_btc                         (USD * 1e18 per BTC)
///   Linear ({T}-BTC):   price = a_stk * 10^d_btc * 1e8 * 1e18 * mNum / (a_btc * 10^d_stk * mDen)
///                       (sats * 1e18 per 1e18 raw token units)
///   where a_* are feed answers, d_* feed decimals, and (mNum, mDen) depend on OracleConfig.multiplierMode with
///   m = stockToken.uiMultiplier() (1e18 = 1.0): None -> (1, 1); Multiply -> (m, 1e18); Divide -> (1e18, m).
///   Which mode is correct for a given Stock Token feed is V14 and must be logged before a market is added.
///
/// Guards (reasons, see REASON_* constants):
///   - invalid primary round (answer <= 0, answer > 2^96, answeredInRound < roundId, updatedAt == 0 or in
///     the future, decimals > 18, call reverts, normalised price out of domain) -> last accepted price is
///     used, CloseOnly;
///   - staleness: a primary feed older than its heartbeat + grace -> CloseOnly; more than maxCloseStaleness
///     beyond that -> Frozen;
///   - divergence: |primary - secondary| / primary > maxDeviationBps -> CloseOnly (event OracleDivergence);
///     an unusable configured secondary -> CloseOnly; no secondary at all -> singleSource = true;
///   - market hours: outside the market's weekly sessions or on a holiday -> CloseOnly, and liquidations only
///     while the price is not stale;
///   - session-open gap: first round of a session moving > gapBandBps vs the last close -> CloseOnly until
///     GAP_FRESH_ROUNDS further rounds each within the band;
///   - circuit breaker: any round moving > maxMoveBps vs the previous accepted round -> CloseOnly until
///     GAP_FRESH_ROUNDS further rounds each within maxMoveBps, or the governor clears it;
///   - corporate action: uiMultiplier differs from the confirmed snapshot (or is unreadable) -> CloseOnly
///     until the governor confirms;
///   - L2 sequencer (V16): down -> Frozen; up for less than sequencerGraceSec -> CloseOnly;
///   - SableRiskConfig close-only flag -> CloseOnly.
/// Stateful guards (gap, breaker, corporate action, events) advance in `updatePrice`, which anyone may call;
/// `getPrice` returns exactly what `updatePrice` would return now, without writing.
contract SableOracle is ISableOracle {
    uint256 public constant REASON_CONFIG_CLOSE_ONLY = 1 << 0;
    uint256 public constant REASON_STALE = 1 << 1;
    uint256 public constant REASON_INVALID = 1 << 2;
    uint256 public constant REASON_DIVERGENCE = 1 << 3;
    uint256 public constant REASON_SECONDARY_UNAVAILABLE = 1 << 4;
    uint256 public constant REASON_MARKET_CLOSED = 1 << 5;
    uint256 public constant REASON_SEQUENCER_DOWN = 1 << 6;
    uint256 public constant REASON_SEQUENCER_GRACE = 1 << 7;
    uint256 public constant REASON_CIRCUIT_BREAKER = 1 << 8;
    uint256 public constant REASON_GAP_PENDING = 1 << 9;
    uint256 public constant REASON_CORPORATE_ACTION = 1 << 10;
    uint256 public constant REASON_FROZEN_STALE = 1 << 11;
    uint256 public constant REASON_NO_PRICE = 1 << 12;
    uint256 public constant FROZEN_MASK = REASON_SEQUENCER_DOWN | REASON_FROZEN_STALE | REASON_NO_PRICE;

    uint256 public constant WEEK = 7 days;
    /// @dev Unix time 0 is a Thursday; Monday 00:00 UTC is 4 days later.
    uint256 public constant WEEK_OFFSET = 3 days;
    uint256 public constant MAX_RAW_ANSWER = type(uint96).max;
    uint256 public constant MAX_PRICE = type(uint96).max;
    uint256 public constant MAX_MULTIPLIER = type(uint96).max;
    uint8 public constant MAX_FEED_DECIMALS = 18;
    uint256 internal constant BPS = 10_000;

    enum Pending {
        None,
        Gap,
        Breaker
    }

    struct State {
        uint256 lastPrice;
        uint256 multiplierSnapshot; // 0 = not yet initialised
        uint64 lastUpdatedAt;
        uint80 lastRoundId;
        Pending pending;
        uint8 confirmations;
        bool diverged;
        bool corporateAction;
        MarketStatus lastStatus;
    }

    ISableRiskConfig public immutable riskConfig;
    address public immutable governor;
    /// @notice L2 sequencer uptime feed (V16); zero when none exists (documented fallback).
    IAggregatorV3 public immutable sequencerFeed;

    mapping(uint256 => State) internal _state;
    mapping(uint256 => Session[]) internal _sessions;
    mapping(uint256 => mapping(uint256 => bool)) public isHoliday;

    struct Round {
        bool ok;
        uint256 answer;
        uint256 updatedAt;
        uint80 roundId;
        uint8 decimals;
    }

    struct Events {
        bool accepted;
        bool breakerTripped;
        bool breakerCleared;
        bool gapDetected;
        bool gapCleared;
        bool divergence;
        bool divergenceCleared;
        bool corporateAction;
        bool statusChanged;
        uint256 moveFrom;
        uint256 moveBps;
        uint256 secondaryPrice;
        uint256 deviationBps;
        uint256 oldMultiplier;
        uint256 newMultiplier;
        MarketStatus oldStatus;
    }

    struct Ctx {
        uint256 marketId;
        ISableRiskConfig.OracleConfig cfg;
        ISableRiskConfig.MarketParams mp;
        uint256 mNum;
        uint256 mDen;
        bool multOk;
        uint256 mult;
    }

    modifier onlyGovernor() {
        if (msg.sender != governor) revert NotGovernor();
        _;
    }

    constructor(ISableRiskConfig riskConfig_, IAggregatorV3 sequencerFeed_) {
        if (address(riskConfig_) == address(0)) revert ZeroAddress();
        riskConfig = riskConfig_;
        governor = riskConfig_.governor();
        sequencerFeed = sequencerFeed_;
    }

    // ------------------------------------------------------------------------------------------- views

    function getPrice(uint256 marketId) external view returns (PriceData memory pd) {
        (pd,,) = _compute(marketId);
    }

    function executionCheck(uint256 marketId, uint256 requestTime)
        external
        view
        returns (ExecutionCheck check, PriceData memory pd)
    {
        (pd,,) = _compute(marketId);
        uint256 deadline = requestTime + riskConfig.maxExecutionDelaySec();
        if (pd.updatedAt > requestTime) {
            check = pd.updatedAt <= deadline ? ExecutionCheck.Ok : ExecutionCheck.Expired;
        } else {
            check = block.timestamp > deadline ? ExecutionCheck.Expired : ExecutionCheck.NotYetFresh;
        }
    }

    function isSingleSource(uint256 marketId) public view returns (bool) {
        ISableRiskConfig.OracleConfig memory cfg = riskConfig.oracleConfig(marketId);
        return _singleSource(cfg);
    }

    function state(uint256 marketId) external view returns (State memory) {
        return _state[marketId];
    }

    function sessions(uint256 calendarId) external view returns (Session[] memory) {
        return _sessions[calendarId];
    }

    function isSessionOpen(uint256 calendarId, uint256 timestamp) public view returns (bool open) {
        if (calendarId == 0) return true;
        (open,) = _sessionAt(calendarId, timestamp);
    }

    // ------------------------------------------------------------------------------------------- update

    /// @notice Reads the feeds, advances the stateful guards and returns the price data. Permissionless.
    function updatePrice(uint256 marketId) external returns (PriceData memory pd) {
        State memory ns;
        Events memory ev;
        (pd, ns, ev) = _compute(marketId);
        _state[marketId] = ns;
        if (ev.corporateAction) emit CorporateActionDetected(marketId, ev.oldMultiplier, ev.newMultiplier);
        if (ev.breakerTripped) emit CircuitBreakerTripped(marketId, ev.moveFrom, ns.lastPrice, ev.moveBps);
        if (ev.breakerCleared) emit CircuitBreakerCleared(marketId, false);
        if (ev.gapDetected) emit GapDetected(marketId, ev.moveFrom, ns.lastPrice, ev.moveBps);
        if (ev.gapCleared) emit GapCleared(marketId);
        if (ev.accepted) emit PriceAccepted(marketId, ns.lastRoundId, ns.lastPrice, ns.lastUpdatedAt);
        if (ev.divergence) emit OracleDivergence(marketId, pd.price, ev.secondaryPrice, ev.deviationBps);
        if (ev.divergenceCleared) emit OracleDivergenceCleared(marketId);
        if (ev.statusChanged) emit MarketStatusChanged(marketId, ev.oldStatus, pd.status, pd.reasons);
    }

    // ------------------------------------------------------------------------------------------- governor

    /// @notice Sets the weekly sessions of a calendar (UTC seconds since Monday 00:00). Must be sorted and
    ///         non-overlapping; DST shifts are applied by the governor updating the windows.
    function setCalendar(uint256 calendarId, Session[] calldata sessions_) external onlyGovernor {
        if (calendarId == 0) revert InvalidCalendar();
        uint256 prevEnd = 0;
        for (uint256 i = 0; i < sessions_.length; i++) {
            Session calldata s = sessions_[i];
            if (s.start >= s.end || s.end > WEEK || (i > 0 && s.start < prevEnd)) revert InvalidCalendar();
            prevEnd = s.end;
        }
        delete _sessions[calendarId];
        for (uint256 i = 0; i < sessions_.length; i++) {
            _sessions[calendarId].push(sessions_[i]);
        }
        emit CalendarSet(calendarId, sessions_);
    }

    /// @notice Marks a UTC day (unix time / 1 days) as a holiday: sessions starting that day do not open.
    function setHoliday(uint256 calendarId, uint256 day, bool closed) external onlyGovernor {
        if (calendarId == 0) revert InvalidCalendar();
        isHoliday[calendarId][day] = closed;
        emit HolidaySet(calendarId, day, closed);
    }

    function clearCircuitBreaker(uint256 marketId) external onlyGovernor {
        State storage s = _state[marketId];
        if (s.pending != Pending.Breaker) revert NoPendingAction();
        s.pending = Pending.None;
        s.confirmations = 0;
        emit CircuitBreakerCleared(marketId, true);
    }

    /// @notice Accepts the current uiMultiplier after a corporate action (V29) and lifts the close-only.
    function confirmCorporateAction(uint256 marketId) external onlyGovernor {
        ISableRiskConfig.OracleConfig memory cfg = riskConfig.oracleConfig(marketId);
        if (cfg.stockToken == address(0)) revert NoPendingAction();
        (bool ok, uint256 m) = _readMultiplier(cfg.stockToken);
        if (!ok) revert NoPendingAction();
        State storage s = _state[marketId];
        s.multiplierSnapshot = m;
        s.corporateAction = false;
        emit CorporateActionConfirmed(marketId, m);
    }

    // ------------------------------------------------------------------------------------------- core

    function _compute(uint256 marketId) internal view returns (PriceData memory pd, State memory ns, Events memory ev) {
        Ctx memory c;
        c.marketId = marketId;
        c.cfg = riskConfig.oracleConfig(marketId);
        c.mp = riskConfig.marketParams(marketId);
        ns = _state[marketId];
        ev.oldStatus = ns.lastStatus;

        _multiplier(c, ns, ev);
        if (ns.corporateAction || !c.multOk) pd.reasons |= REASON_CORPORATE_ACTION;

        (bool ok, uint256 price, Round memory asset, uint256 overdue) = _primary(c);
        if (ok) {
            _accept(c, ns, ev, price, asset);
            pd.price = price;
            pd.updatedAt = asset.updatedAt;
            pd.roundId = asset.roundId;
            _secondary(c, ns, ev, pd, price);
        } else {
            pd.reasons |= REASON_INVALID;
            pd.price = ns.lastPrice;
            pd.updatedAt = ns.lastUpdatedAt;
            pd.roundId = ns.lastRoundId;
            if (ns.lastPrice == 0) {
                pd.reasons |= REASON_NO_PRICE;
            } else {
                uint256 age = block.timestamp - ns.lastUpdatedAt;
                uint256 thr = c.mp.heartbeatSec + c.mp.graceSec;
                overdue = age > thr ? age - thr : 0;
            }
        }
        if (overdue > 0) pd.reasons |= REASON_STALE;
        if (overdue > c.mp.maxCloseStalenessSec) pd.reasons |= REASON_FROZEN_STALE;

        if (ns.pending == Pending.Breaker) pd.reasons |= REASON_CIRCUIT_BREAKER;
        if (ns.pending == Pending.Gap) pd.reasons |= REASON_GAP_PENDING;
        if (c.cfg.calendarId != 0 && !isSessionOpen(c.cfg.calendarId, block.timestamp)) {
            pd.reasons |= REASON_MARKET_CLOSED;
        }
        pd.reasons |= _sequencerReasons();
        if (riskConfig.isCloseOnly(marketId)) pd.reasons |= REASON_CONFIG_CLOSE_ONLY;

        pd.singleSource = _singleSource(c.cfg);
        if (pd.reasons & FROZEN_MASK != 0) pd.status = MarketStatus.Frozen;
        else if (pd.reasons != 0) pd.status = MarketStatus.CloseOnly;
        else pd.status = MarketStatus.Open;
        pd.liquidationsAllowed = pd.status != MarketStatus.Frozen
            && !((pd.reasons & REASON_MARKET_CLOSED != 0) && (pd.reasons & REASON_STALE != 0));

        ns.lastStatus = pd.status;
        ev.statusChanged = pd.status != ev.oldStatus;
    }

    function _multiplier(Ctx memory c, State memory ns, Events memory ev) internal view {
        c.mNum = 1;
        c.mDen = 1;
        c.multOk = true;
        if (c.cfg.stockToken == address(0)) return;
        (c.multOk, c.mult) = _readMultiplier(c.cfg.stockToken);
        if (!c.multOk) return;
        if (ns.multiplierSnapshot == 0) {
            ns.multiplierSnapshot = c.mult;
        } else if (c.mult != ns.multiplierSnapshot && !ns.corporateAction) {
            ns.corporateAction = true;
            ev.corporateAction = true;
            ev.oldMultiplier = ns.multiplierSnapshot;
            ev.newMultiplier = c.mult;
        }
        if (c.cfg.multiplierMode == ISableRiskConfig.MultiplierMode.Multiply) {
            (c.mNum, c.mDen) = (c.mult, 1e18);
        } else if (c.cfg.multiplierMode == ISableRiskConfig.MultiplierMode.Divide) {
            (c.mNum, c.mDen) = (1e18, c.mult);
        }
    }

    /// @return ok primary price usable; price normalised; asset the asset feed round; overdue seconds beyond
    ///         heartbeat + grace of the most overdue primary feed (0 if fresh).
    function _primary(Ctx memory c)
        internal
        view
        returns (bool ok, uint256 price, Round memory asset, uint256 overdue)
    {
        asset = _read(c.cfg.primaryFeed);
        if (c.cfg.kind == ISableRiskConfig.MarketKind.Inverse) {
            if (!asset.ok) return (false, 0, asset, 0);
            price = _inversePrice(asset);
            overdue = _overdue(asset.updatedAt, c.mp.heartbeatSec + c.mp.graceSec);
        } else {
            Round memory btc = _read(c.cfg.btcFeed);
            bool needMult = c.cfg.multiplierMode != ISableRiskConfig.MultiplierMode.None;
            if (!asset.ok || !btc.ok || (needMult && !c.multOk)) return (false, 0, asset, 0);
            price = _linearPrice(asset, btc, c.mNum, c.mDen);
            overdue = Math.max(
                _overdue(asset.updatedAt, c.mp.heartbeatSec + c.mp.graceSec),
                _overdue(btc.updatedAt, c.mp.btcHeartbeatSec + c.mp.graceSec)
            );
        }
        ok = price >= 1 && price < MAX_PRICE;
        if (!ok) overdue = 0;
    }

    function _accept(Ctx memory c, State memory ns, Events memory ev, uint256 price, Round memory asset) internal view {
        if (asset.roundId == ns.lastRoundId && asset.updatedAt == ns.lastUpdatedAt) return;
        uint256 gapThreshold = c.mp.gapBandBps;
        if (ns.lastPrice != 0) {
            uint256 last = ns.lastPrice;
            uint256 move = Math.mulDiv(price > last ? price - last : last - price, BPS, last, Math.Rounding.Ceil);
            uint256 fresh = riskConfig.gapFreshRounds();
            if (move > c.mp.maxMoveBps) {
                ns.pending = Pending.Breaker;
                ns.confirmations = 0;
                (ev.breakerTripped, ev.moveFrom, ev.moveBps) = (true, last, move);
            } else if (ns.pending == Pending.Breaker) {
                ns.confirmations++;
                if (ns.confirmations >= fresh) {
                    (ns.pending, ns.confirmations, ev.breakerCleared) = (Pending.None, 0, true);
                }
            } else if (ns.pending == Pending.Gap) {
                ns.confirmations = move > gapThreshold ? 0 : ns.confirmations + 1;
                if (ns.confirmations >= fresh) {
                    (ns.pending, ns.confirmations, ev.gapCleared) = (Pending.None, 0, true);
                }
            } else if (
                c.cfg.calendarId != 0 && move > gapThreshold
                    && _firstRoundOfSession(c.cfg.calendarId, ns.lastUpdatedAt, asset.updatedAt)
            ) {
                ns.pending = Pending.Gap;
                ns.confirmations = 0;
                (ev.gapDetected, ev.moveFrom, ev.moveBps) = (true, last, move);
            }
        }
        ns.lastPrice = price;
        ns.lastUpdatedAt = uint64(asset.updatedAt);
        ns.lastRoundId = asset.roundId;
        ev.accepted = true;
    }

    function _secondary(Ctx memory c, State memory ns, Events memory ev, PriceData memory pd, uint256 price)
        internal
        view
    {
        if (_singleSource(c.cfg)) return;
        bool ok;
        uint256 p2;
        if (c.cfg.kind == ISableRiskConfig.MarketKind.Inverse) {
            Round memory r = _read(c.cfg.secondaryFeed);
            ok = r.ok && _overdue(r.updatedAt, c.mp.heartbeatSec + c.mp.graceSec) == 0;
            if (ok) p2 = _inversePrice(r);
        } else {
            Round memory s = _read(c.cfg.secondaryFeed != address(0) ? c.cfg.secondaryFeed : c.cfg.primaryFeed);
            Round memory b = _read(c.cfg.btcSecondaryFeed != address(0) ? c.cfg.btcSecondaryFeed : c.cfg.btcFeed);
            ok = s.ok && b.ok && _overdue(s.updatedAt, c.mp.heartbeatSec + c.mp.graceSec) == 0
                && _overdue(b.updatedAt, c.mp.btcHeartbeatSec + c.mp.graceSec) == 0
                && (c.cfg.multiplierMode == ISableRiskConfig.MultiplierMode.None || c.multOk);
            if (ok) p2 = _linearPrice(s, b, c.mNum, c.mDen);
        }
        if (!ok || p2 == 0) {
            pd.reasons |= REASON_SECONDARY_UNAVAILABLE;
            return;
        }
        uint256 dev = Math.mulDiv(price > p2 ? price - p2 : p2 - price, BPS, price, Math.Rounding.Ceil);
        if (dev > c.mp.maxDeviationBps) {
            pd.reasons |= REASON_DIVERGENCE;
            if (!ns.diverged) (ev.divergence, ev.secondaryPrice, ev.deviationBps) = (true, p2, dev);
            ns.diverged = true;
        } else if (ns.diverged) {
            ns.diverged = false;
            ev.divergenceCleared = true;
        }
    }

    function _sequencerReasons() internal view returns (uint256) {
        if (address(sequencerFeed) == address(0)) return 0;
        try sequencerFeed.latestRoundData() returns (uint80, int256 answer, uint256 startedAt, uint256, uint80) {
            // Chainlink L2 sequencer feed: 0 = up, 1 = down; startedAt = when the status last changed.
            if (answer != 0 || startedAt == 0 || startedAt > block.timestamp) return REASON_SEQUENCER_DOWN;
            if (block.timestamp - startedAt < riskConfig.sequencerGraceSec()) return REASON_SEQUENCER_GRACE;
            return 0;
        } catch {
            return REASON_SEQUENCER_DOWN;
        }
    }

    // ------------------------------------------------------------------------------------------- helpers

    function _read(address feed) internal view returns (Round memory r) {
        if (feed.code.length == 0) return r;
        try IAggregatorV3(feed).decimals() returns (uint8 d) {
            if (d > MAX_FEED_DECIMALS) return r;
            r.decimals = d;
        } catch {
            return r;
        }
        try IAggregatorV3(feed).latestRoundData() returns (
            uint80 roundId, int256 answer, uint256, uint256 updatedAt, uint80 answeredInRound
        ) {
            // forge-lint: disable-next-line(unsafe-typecast)
            if (answer <= 0 || uint256(answer) > MAX_RAW_ANSWER) return r; // answer > 0 checked first
            if (answeredInRound < roundId || updatedAt == 0 || updatedAt > block.timestamp) return r;
            r.ok = true;
            // forge-lint: disable-next-line(unsafe-typecast)
            r.answer = uint256(answer); // 0 < answer <= 2^96 checked above
            r.updatedAt = updatedAt;
            r.roundId = roundId;
        } catch {
            return r;
        }
    }

    function _readMultiplier(address token) internal view returns (bool ok, uint256 m) {
        if (token.code.length == 0) return (false, 0);
        try IUiMultiplier(token).uiMultiplier() returns (uint256 v) {
            if (v == 0 || v > MAX_MULTIPLIER) return (false, 0);
            return (true, v);
        } catch {
            return (false, 0);
        }
    }

    /// @dev USD * 1e18 per BTC, Floor.
    function _inversePrice(Round memory btc) internal pure returns (uint256) {
        return btc.answer * 1e18 / (10 ** btc.decimals);
    }

    /// @dev sats * 1e18 per token, Floor. Operand bounds: x = a_stk*10^d_btc < 2^157, y = 1e26*mNum < 2^183,
    ///      d = a_btc*10^d_stk*mDen < 2^253. If x*y overflows 256 bits and d < 2^160 the quotient is far above
    ///      the 2^96 price domain, so 0 (= invalid) is returned instead of letting mulDiv revert.
    function _linearPrice(Round memory stk, Round memory btc, uint256 mNum, uint256 mDen)
        internal
        pure
        returns (uint256)
    {
        uint256 x = stk.answer * (10 ** btc.decimals);
        uint256 y = 1e26 * mNum; // 1e8 sats per BTC * 1e18 fixed-point scale
        uint256 d = btc.answer * (10 ** stk.decimals) * mDen;
        (bool fits,) = Math.tryMul(x, y);
        if (!fits && d < (1 << 160)) return 0;
        return Math.mulDiv(x, y, d, Math.Rounding.Floor);
    }

    function _overdue(uint256 updatedAt, uint256 threshold) internal view returns (uint256) {
        uint256 age = block.timestamp - updatedAt;
        return age > threshold ? age - threshold : 0;
    }

    function _singleSource(ISableRiskConfig.OracleConfig memory cfg) internal pure returns (bool) {
        return cfg.secondaryFeed == address(0) && cfg.btcSecondaryFeed == address(0);
    }

    /// @return open whether `t` is inside a session whose start day is not a holiday; start its start time.
    function _sessionAt(uint256 calendarId, uint256 t) internal view returns (bool open, uint256 start) {
        uint256 sow = (t + WEEK_OFFSET) % WEEK;
        Session[] storage ss = _sessions[calendarId];
        for (uint256 i = 0; i < ss.length; i++) {
            if (sow >= ss[i].start && sow < ss[i].end) {
                start = t - (sow - ss[i].start);
                return (!isHoliday[calendarId][start / 1 days], start);
            }
        }
        return (false, 0);
    }

    function _firstRoundOfSession(uint256 calendarId, uint256 prevUpdatedAt, uint256 updatedAt)
        internal
        view
        returns (bool)
    {
        (bool open, uint256 start) = _sessionAt(calendarId, updatedAt);
        return open && prevUpdatedAt < start;
    }
}
