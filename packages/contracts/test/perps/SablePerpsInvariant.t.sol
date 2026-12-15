// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SablePerpsBase} from "./SablePerpsBase.sol";
import {MockAggregator} from "./mocks/MockAggregator.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {SablePerpsCalc} from "../../src/perps/SablePerpsCalc.sol";
import {SablePerpsViews} from "../../src/perps/SablePerpsViews.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {ISableOracle} from "../../src/perps/interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "../../src/perps/interfaces/ISableRiskConfig.sol";
import {IPerpsAggregates} from "../../src/perps/interfaces/IPerpsAggregates.sol";

/// @notice Drives SablePerps + SablePool + SableOracle with random traders, keepers, liquidators, LPs, a governor and
///         adversarial price paths (moves, gaps tripping the breaker, stale periods, secondary divergence, market-
///         hours transitions, sequencer downtime) on test-only aggregators. Property violations seen inside an
///         action are latched in ghost flags (a revert inside a handler is ignored by the fuzzer); global ledgers
///         are reconciled from pool / perps events.
contract PerpsHandler is Test {
    struct Sys {
        SablePerps perps;
        SablePerpsViews views;
        SableOracle oracle;
        SablePool pool;
        SableRiskConfig rc;
        IERC20 sats;
        MockAggregator btcFeed;
        MockAggregator btcFeed2;
        MockAggregator stkFeed;
        MockAggregator stkFeed2;
        MockAggregator seq;
        address gov;
    }

    uint256 internal constant MIN_FEE = 100;
    Sys internal s;
    address[] public actors;
    address[] public lps;
    address public keeper = makeAddr("inv-keeper");
    address public liquidator = makeAddr("inv-liquidator");
    address public stranger = makeAddr("inv-stranger");

    int256 public btcUsd = 100_000e8;
    int256 public stkUsd = 500e8;
    int256 public btcDivBps;
    int256 public stkDivBps;
    uint80 internal seqRound = 1;
    bool internal seqDown;
    uint256[] internal pending;
    uint256[] internal lpRequests;

    // latched property violations
    string public violation;

    // ledgers reconciled from events
    int256 public ghostSettledFunding;
    uint256 public ghostUncovered;
    int256 public ghostTotalAssets;
    int256 public ghostInsurance;

    // coverage of the paths
    mapping(bytes32 => uint256) public calls;
    uint256 public opens;
    uint256 public closes;
    uint256 public decreases;
    uint256 public cancels;
    uint256 public liquidations;
    uint256 public badDebts;

    bytes32 internal constant EV_DEPOSIT = keccak256("Deposit(address,address,uint256,uint256)");
    bytes32 internal constant EV_CLAIMED = keccak256("WithdrawalClaimed(uint256,address,uint256,uint256)");
    bytes32 internal constant EV_PROFIT = keccak256("ProfitPaid(uint256,uint256)");
    bytes32 internal constant EV_INFLOW = keccak256("Inflow(uint8,uint256,uint256)");
    bytes32 internal constant EV_BADDEBT = keccak256("BadDebtCovered(uint256,uint256,uint256,uint256)");
    bytes32 internal constant EV_DONATION = keccak256("DonationAbsorbed(uint256)");
    bytes32 internal constant EV_SETTLED = keccak256("PositionSettled(address,uint256,int256,uint256)");
    bytes32 internal constant EV_SHORTFALL = keccak256("FundingShortfall(address,uint256,uint256,uint256)");
    bytes32 internal constant EV_OPENED =
        keccak256("PositionOpened(address,uint256,bool,uint256,uint256,uint256,uint256,uint256)");
    bytes32 internal constant EV_INCREASED =
        keccak256("PositionIncreased(address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)");
    bytes32 internal constant EV_EXECUTED = keccak256("OrderExecuted(uint256,address,uint256)");
    bytes32 internal constant EV_CANCELLED = keccak256("OrderCancelled(uint256,address,uint8)");
    bytes32 internal constant EV_DECREASED =
        keccak256("PositionDecreased(address,uint256,uint256,uint256,int256,uint256,uint256,uint256,uint256,uint256)");
    bytes32 internal constant EV_CLOSED = keccak256("PositionClosed(address,uint256,uint256,int256,uint256,uint256)");
    bytes32 internal constant EV_LIQUIDATED =
        keccak256("Liquidated(address,uint256,address,uint256,uint256,int256,uint256,uint256,uint256)");

    constructor(Sys memory s_, address[] memory actors_, address[] memory lps_) {
        s = s_;
        actors = actors_;
        lps = lps_;
        ghostTotalAssets = int256(s.pool.totalAssets());
        ghostInsurance = int256(s.pool.insuranceAssets());
    }

    // ================================================================== trader actions

    function deposit(uint256 a, uint256 amount) external {
        address who = _actor(a);
        amount = _bound(amount, 1, 5e7);
        _record();
        vm.prank(who);
        s.perps.depositCollateral(amount);
        _consume(address(0));
        calls["deposit"]++;
    }

    function withdraw(uint256 a, uint256 amount) external {
        address who = _actor(a);
        uint256 free = s.perps.freeCollateral(who);
        if (free == 0) return;
        amount = _bound(amount, 1, free);
        _record();
        vm.prank(who);
        s.perps.withdrawCollateral(who, amount);
        _consume(address(0));
        calls["withdraw"]++;
    }

    function requestIncrease(uint256 a, uint256 m, bool isLong, uint256 size, uint256 coll, uint256 acc) external {
        address who = _actor(a);
        m = m % 2;
        SablePerpsCalc.Position memory p = s.views.getPosition(who, m);
        if (p.size != 0 && acc % 10 != 0) isLong = p.isLong; // mostly the right side; sometimes a mismatch
        size = acc % 7 == 0 ? 0 : (m == 0 ? _bound(size, 1e18, 300_000e18) : _bound(size, 1e18, 600e18));
        if (size == 0 && p.size == 0) size = 1e18;
        coll = _collateralFor(m, size, coll);
        _fund(who, coll + MIN_FEE);
        uint256 acceptable = _acceptable(m, isLong, true, acc);
        vm.prank(who);
        try s.perps
        .requestOrder(m, isLong, size, coll, acceptable, MIN_FEE, SablePerps.OrderKind.MarketIncrease) returns (
            uint256 id
        ) {
            pending.push(id);
            calls["requestIncrease"]++;
        } catch {}
    }

    /// Request + fresh round + keeper execution in one step (the common happy path).
    function openNow(uint256 a, uint256 m, bool isLong, uint256 size, uint256 lev) external {
        address who = _actor(a);
        m = m % 2;
        SablePerpsCalc.Position memory p = s.views.getPosition(who, m);
        if (p.size != 0) isLong = p.isLong;
        size = m == 0 ? _bound(size, 1e18, 300_000e18) : _bound(size, 1e18, 600e18);
        uint256 coll = _collateralFor(m, size, lev);
        _fund(who, coll + MIN_FEE);
        vm.prank(who);
        try s.perps
            .requestOrder(
                m, isLong, size, coll, isLong ? type(uint256).max : 0, MIN_FEE, SablePerps.OrderKind.MarketIncrease
            ) returns (
            uint256 id
        ) {
            pending.push(id);
            this.executeOrder(pending.length - 1, 1);
            calls["openNow"]++;
        } catch {}
    }

    /// Collateral for `size` at a random leverage of 1x..30x (beyond the cap sometimes: exercises the cancel).
    function _collateralFor(uint256 m, uint256 size, uint256 seed) internal view returns (uint256) {
        uint256 price = s.oracle.getPrice(m).price;
        uint256 n = PerpsMath.notional(m == 0, size, price);
        return n / _bound(seed, 1, 30) + 1_000;
    }

    function requestDecrease(uint256 a, uint256 m, uint256 frac, uint256 collOut, uint256 acc) external {
        address who = _actor(a);
        m = m % 2;
        SablePerpsCalc.Position memory p = s.views.getPosition(who, m);
        if (p.size == 0) return;
        uint256 size = frac % 2 == 0 ? p.size : p.size * _bound(frac, 0, 110) / 100; // half are full closes
        collOut = collOut % 3 == 0 ? _bound(collOut, 0, p.collateral) : 0;
        if (size == 0 && collOut == 0) size = p.size;
        _fund(who, MIN_FEE);
        uint256 acceptable = _acceptable(m, p.isLong, false, acc);
        vm.prank(who);
        try s.perps
        .requestOrder(m, p.isLong, size, collOut, acceptable, MIN_FEE, SablePerps.OrderKind.MarketDecrease) returns (
            uint256 id
        ) {
            pending.push(id);
            calls["requestDecrease"]++;
        } catch {}
    }

    function cancelOrder(uint256 seed) external {
        if (pending.length == 0) return;
        uint256 k = seed % pending.length;
        uint256 id = pending[k];
        SablePerps.Order memory o = s.views.getOrder(id);
        bytes32[] memory before = _snap();
        _record();
        vm.prank(o.account);
        s.perps.cancelOrder(id);
        _consume(address(0));
        _checkUnchanged(before, address(0), "P6: cancel changed a position");
        _drop(k);
        cancels++;
        calls["cancelOrder"]++;
    }

    /// Keeper executes a pending order, usually after a fresh round arrived.
    function executeOrder(uint256 seed, uint256 dt) external {
        if (pending.length == 0) return;
        if (dt % 4 != 0) _tick(_bound(dt, 1, 60));
        uint256 k = seed % pending.length;
        uint256 id = pending[k];
        SablePerps.Order memory o = s.views.getOrder(id);
        ISableOracle.PriceData memory pd = s.oracle.getPrice(o.market);
        bytes32[] memory before = _snap();
        _record();
        vm.prank(keeper);
        try s.perps.executeOrder(id) {
            _drop(k);
            Vm.Log[] memory logs = _consume(o.account);
            _checkUnchanged(before, o.account, "P6: execute changed another account");
            _checkExecution(o, pd, logs);
            calls["executeOrder"]++;
        } catch {
            vm.getRecordedLogs();
        }
    }

    function liquidate(uint256 a, uint256 m) external {
        address who = _actor(a);
        m = m % 2;
        if (s.views.getPosition(who, m).size == 0) return;
        (PerpsMath.PositionHealth memory h,,,,) = s.views.positionHealth(who, m);
        ISableOracle.PriceData memory pd = s.oracle.getPrice(m);
        bytes32[] memory before = _snap();
        _record();
        vm.prank(liquidator);
        try s.perps.liquidate(who, m) {
            Vm.Log[] memory logs = _consume(who);
            _checkUnchanged(before, who, "P6: liquidation changed another account");
            if (!h.liquidatable) _flag("P4: liquidated above maintenance");
            if (!pd.liquidationsAllowed) _flag("P9: liquidated while liquidations are paused");
            if (s.views.getPosition(who, m).size != 0) _flag("P4: position left open after liquidation");
            for (uint256 i = 0; i < logs.length; i++) {
                if (logs[i].topics[0] == EV_LIQUIDATED) {
                    (,,,,, uint256 bad) =
                        abi.decode(logs[i].data, (uint256, uint256, int256, uint256, uint256, uint256));
                    if (bad != 0) badDebts++;
                }
            }
            liquidations++;
            calls["liquidate"]++;
        } catch {
            vm.getRecordedLogs();
            if (h.liquidatable && pd.liquidationsAllowed) _flag("P4: liquidatable position could not be liquidated");
        }
    }

    function pokeFunding(uint256 m) external {
        m = m % 2;
        ISableOracle.PriceData memory pd = s.oracle.getPrice(m);
        bool frozen = pd.status == ISableOracle.MarketStatus.Frozen;
        _record();
        try s.perps.pokeFunding(m) {
            _consume(address(0));
            if (frozen) _flag("P9: funding poked while frozen");
            calls["pokeFunding"]++;
        } catch {
            vm.getRecordedLogs();
            if (!frozen) _flag("P9: funding poke refused while not frozen");
        }
    }

    /// A non-owner tries to cancel someone's order or move collateral it does not have (P6).
    function strangerActs(uint256 seed) external {
        bytes32[] memory before = _snap();
        if (pending.length != 0) {
            uint256 id = pending[seed % pending.length];
            vm.prank(stranger);
            try s.perps.cancelOrder(id) {
                _flag("P6: stranger cancelled an order");
            } catch {}
        }
        vm.prank(stranger);
        try s.perps.withdrawCollateral(stranger, 1) {
            _flag("P6: stranger withdrew collateral");
        } catch {}
        _checkUnchanged(before, address(0), "P6: stranger changed a position");
        calls["strangerActs"]++;
    }

    // ================================================================== LPs

    function lpDeposit(uint256 l, uint256 amount) external {
        address who = lps[l % lps.length];
        amount = _bound(amount, 1e6, 2e10);
        if (s.sats.balanceOf(who) < amount) return;
        _record();
        vm.prank(who);
        try s.pool.deposit(amount, who) {
            _consume(address(0));
            calls["lpDeposit"]++;
        } catch {
            vm.getRecordedLogs();
        }
    }

    function lpRequestWithdrawal(uint256 l, uint256 frac) external {
        address who = lps[l % lps.length];
        uint256 shares = s.pool.balanceOf(who) * _bound(frac, 1, 50) / 100;
        if (shares == 0) return;
        vm.prank(who);
        lpRequests.push(s.pool.requestWithdrawal(shares));
        calls["lpRequestWithdrawal"]++;
    }

    function lpClaim(uint256 seed) external {
        if (lpRequests.length == 0) return;
        uint256 id = lpRequests[seed % lpRequests.length];
        address owner = s.pool.withdrawalRequest(id).owner;
        _record();
        vm.prank(owner);
        try s.pool.claimWithdrawal(id) {
            _consume(address(0));
            calls["lpClaim"]++;
        } catch {
            vm.getRecordedLogs();
        }
    }

    // ================================================================== prices and time

    function moveBtc(int256 bps, uint256 dt) external {
        btcUsd = _clamp(btcUsd * (10_000 + _bound(bps, -900, 900)) / 10_000, 20_000e8, 500_000e8);
        _tick(_bound(dt, 1, 900));
        calls["moveBtc"]++;
    }

    function moveStock(int256 bps, uint256 dt) external {
        stkUsd = _clamp(stkUsd * (10_000 + _bound(bps, -1500, 1500)) / 10_000, 50e8, 5_000e8);
        _tick(_bound(dt, 1, 900));
        calls["moveStock"]++;
    }

    /// A gap beyond maxMoveBps: trips the circuit breaker (close-only for a few rounds).
    function gap(uint256 m, bool up, uint256 bps) external {
        int256 f = int256(10_000) + (up ? int256(1) : int256(-1)) * int256(_bound(bps, 1500, 4000));
        if (m % 2 == 0) btcUsd = _clamp(btcUsd * f / 10_000, 20_000e8, 500_000e8);
        else stkUsd = _clamp(stkUsd * f / 10_000, 50e8, 5_000e8);
        _tick(1);
        calls["gap"]++;
    }

    function diverge(uint256 m, int256 bps) external {
        int256 d = bps % 4 != 0 ? int256(0) : _bound(bps, -500, 500); // mostly back in agreement
        if (m % 2 == 0) btcDivBps = d;
        else stkDivBps = d;
        _tick(1);
        calls["diverge"]++;
    }

    /// Time passes with no new rounds: stale (close-only), then frozen.
    function goStale(uint256 dt) external {
        vm.warp(block.timestamp + _bound(dt, 600, 3 hours));
        vm.roll(block.number + 1);
        calls["goStale"]++;
    }

    /// Hours pass (crosses session opens / closes / weekends of the stock calendar) with fresh rounds after.
    function passHours(uint256 h) external {
        _tick(_bound(h, 1 hours, 30 hours));
        calls["passHours"]++;
    }

    /// Sequencer goes down (rarely) or comes back up (grace period follows).
    function sequencer(uint256 seed) external {
        bool down = seed % 4 == 0;
        if (down == seqDown) return;
        seqDown = down;
        seqRound++;
        s.seq.setRaw(seqRound, down ? int256(1) : int256(0), block.timestamp, block.timestamp, seqRound);
        _tick(1);
        calls["sequencer"]++;
    }

    // ================================================================== governor (P7)

    function govMarketParams(uint256 m, uint256 fee, uint256 mmr, uint256 lev, uint256 cap) external {
        m = m % 2;
        ISableRiskConfig.MarketParams memory p = s.rc.marketParams(m);
        p.feeBps = _bound(fee, 0, 30);
        p.mmrBps = _bound(mmr, 50, 1000);
        p.maxLeverageX = _bound(lev, 1, 9_999 / (p.feeBps + p.mmrBps));
        if (p.maxLeverageX > 50) p.maxLeverageX = 50;
        p.oiCapLong = _bound(cap, 1e22, 1e27);
        p.oiCapShort = _bound(cap >> 8, 1e22, 1e27);
        _governor(abi.encodeCall(SableRiskConfig.setMarketParams, (m, p)));
    }

    function govGlobal(uint8 which, uint256 v) external {
        ISableRiskConfig.GlobalParam p;
        which = which % 7;
        if (which == 0) (p, v) = (ISableRiskConfig.GlobalParam.FundingK, _bound(v, 0, 1e12));
        else if (which == 1) (p, v) = (ISableRiskConfig.GlobalParam.FundingMaxRate, _bound(v, 0, 1e12));
        else if (which == 2) (p, v) = (ISableRiskConfig.GlobalParam.BorrowRateAtFullUtil, _bound(v, 0, 1e12));
        else if (which == 3) (p, v) = (ISableRiskConfig.GlobalParam.SkewFeeCapBps, _bound(v, 0, 100));
        else if (which == 4) (p, v) = (ISableRiskConfig.GlobalParam.MaxProfitMultiple, _bound(v, 1, 20));
        else if (which == 5) (p, v) = (ISableRiskConfig.GlobalParam.MaxUtilisationBps, _bound(v, 1000, 9000));
        else (p, v) = (ISableRiskConfig.GlobalParam.LiqFeeBps, _bound(v, 0, 500));
        _governor(abi.encodeCall(SableRiskConfig.setGlobalParam, (p, v)));
    }

    function govCloseOnly(uint256 m, uint256 seed) external {
        _governor(abi.encodeCall(SableRiskConfig.setCloseOnly, (m % 2, seed % 4 == 0)));
    }

    function govClearBreaker(uint256 m) external {
        bytes32[] memory before = _snapFunds();
        vm.prank(s.gov);
        try s.oracle.clearCircuitBreaker(m % 2) {} catch {}
        _checkFunds(before);
        calls["govClearBreaker"]++;
    }

    // ================================================================== views for the invariants

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function pendingCount() external view returns (uint256) {
        return pending.length;
    }

    // ================================================================== internals

    function _governor(bytes memory data) internal {
        bytes32[] memory before = _snapFunds();
        vm.prank(s.gov);
        (bool ok,) = address(s.rc).call(data);
        _checkFunds(before);
        if (ok) calls["governor"]++;
    }

    function _checkExecution(SablePerps.Order memory o, ISableOracle.PriceData memory pd, Vm.Log[] memory logs)
        internal
    {
        bool executed;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter != address(s.perps)) continue;
            bytes32 t = logs[i].topics[0];
            if (t == EV_EXECUTED) executed = true;
            if (t == EV_OPENED || t == EV_INCREASED) {
                uint256 sizeDelta;
                if (t == EV_OPENED) {
                    (, sizeDelta) = abi.decode(logs[i].data, (bool, uint256));
                    opens++;
                } else {
                    (sizeDelta) = abi.decode(logs[i].data, (uint256));
                }
                if (sizeDelta != 0 && pd.status != ISableOracle.MarketStatus.Open) {
                    _flag("P9: size increased while not open");
                }
                if (sizeDelta != 0) _checkCaps(o.market, o.isLong, pd.singleSource);
            }
            if (t == EV_CLOSED) closes++;
            if (t == EV_DECREASED) decreases++;
            if (t == EV_CANCELLED) {
                cancels++;
                uint8 reason = uint8(uint256(bytes32(logs[i].data)));
                if (reason == uint8(SablePerpsCalc.CancelReason.MarketFrozen)) {
                    if (pd.status != ISableOracle.MarketStatus.Frozen) _flag("P9: cancelled as frozen while not");
                }
                if (reason == uint8(SablePerpsCalc.CancelReason.MarketNotOpen)) {
                    if (pd.status == ISableOracle.MarketStatus.Open) _flag("P9: cancelled as not open while open");
                    if (o.kind == SablePerps.OrderKind.MarketDecrease) _flag("P9: decrease blocked by close-only");
                }
            }
        }
        if (executed && pd.status == ISableOracle.MarketStatus.Frozen) _flag("P9: order executed while frozen");
    }

    /// P2 after every successful open, P3 per side (half when single-source).
    function _checkCaps(uint256 m, bool isLong, bool singleSource) internal {
        if (s.pool.reserved() * 10_000 > s.pool.totalAssets() * s.rc.maxUtilisationBps()) {
            _flag("P2: reserved above maxUtilisation after an open");
        }
        ISableRiskConfig.MarketParams memory p = s.rc.marketParams(m);
        uint256 cap = isLong ? p.oiCapLong : p.oiCapShort;
        if (singleSource) cap /= 2;
        (uint256 l, uint256 sh,) = s.views.openInterest(m);
        if ((isLong ? l : sh) > cap) _flag("P3: open interest above cap after an open");
    }

    function _record() internal {
        vm.recordLogs();
    }

    /// Folds the recorded pool / perps events of a successful call into the ledgers.
    function _consume(address) internal returns (Vm.Log[] memory logs) {
        logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            bytes32 t = logs[i].topics[0];
            address e = logs[i].emitter;
            if (e == address(s.pool)) {
                if (t == EV_DEPOSIT) {
                    (uint256 assets,) = abi.decode(logs[i].data, (uint256, uint256));
                    ghostTotalAssets += int256(assets);
                } else if (t == EV_CLAIMED) {
                    (, uint256 assets) = abi.decode(logs[i].data, (uint256, uint256));
                    ghostTotalAssets -= int256(assets);
                } else if (t == EV_PROFIT) {
                    (, uint256 profit) = abi.decode(logs[i].data, (uint256, uint256));
                    ghostTotalAssets -= int256(profit);
                } else if (t == EV_INFLOW) {
                    (uint256 toLp, uint256 toIns) = abi.decode(logs[i].data, (uint256, uint256));
                    ghostTotalAssets += int256(toLp);
                    ghostInsurance += int256(toIns);
                } else if (t == EV_BADDEBT) {
                    (, uint256 fromIns, uint256 fromLp,) =
                        abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
                    ghostTotalAssets -= int256(fromLp);
                    ghostInsurance -= int256(fromIns);
                } else if (t == EV_DONATION) {
                    ghostInsurance += int256(abi.decode(logs[i].data, (uint256)));
                }
            } else if (e == address(s.perps)) {
                if (t == EV_SETTLED) {
                    (int256 f,) = abi.decode(logs[i].data, (int256, uint256));
                    ghostSettledFunding += f;
                } else if (t == EV_SHORTFALL) {
                    (uint256 shortfall, uint256 covered) = abi.decode(logs[i].data, (uint256, uint256));
                    ghostUncovered += shortfall - covered;
                }
            }
        }
    }

    function _tick(uint256 dt) internal {
        vm.warp(block.timestamp + dt);
        vm.roll(block.number + 1);
        s.btcFeed.push(btcUsd);
        s.btcFeed2.push(btcUsd * (10_000 + btcDivBps) / 10_000);
        s.stkFeed.push(stkUsd);
        s.stkFeed2.push(stkUsd * (10_000 + stkDivBps) / 10_000);
    }

    function _fund(address who, uint256 needed) internal {
        uint256 free = s.perps.freeCollateral(who);
        if (free >= needed) return;
        _record();
        vm.prank(who);
        s.perps.depositCollateral(needed - free);
        _consume(address(0));
    }

    /// Mostly "any price"; sometimes a tight bound around the current price (exercises the acceptable-price cancel).
    function _acceptable(uint256 m, bool isLong, bool increase, uint256 seed) internal view returns (uint256) {
        bool isMax = isLong == increase;
        if (seed % 5 != 0) return isMax ? type(uint256).max : 0;
        uint256 p = s.oracle.getPrice(m).price;
        uint256 off = p * (seed % 50) / 10_000;
        return isMax ? p + off : (p > off ? p - off : 0);
    }

    function _snap() internal view returns (bytes32[] memory h) {
        h = new bytes32[](actors.length);
        for (uint256 i = 0; i < actors.length; i++) {
            h[i] = keccak256(abi.encode(s.views.getPosition(actors[i], 0), s.views.getPosition(actors[i], 1)));
        }
    }

    function _checkUnchanged(bytes32[] memory before, address subject, string memory what) internal {
        bytes32[] memory a = _snap();
        for (uint256 i = 0; i < actors.length; i++) {
            if (actors[i] != subject && a[i] != before[i]) _flag(what);
        }
    }

    /// Trader free collateral, every position, and every LP share balance (P7).
    function _snapFunds() internal view returns (bytes32[] memory h) {
        h = new bytes32[](actors.length + lps.length);
        for (uint256 i = 0; i < actors.length; i++) {
            h[i] = keccak256(
                abi.encode(
                    s.perps.freeCollateral(actors[i]),
                    s.views.getPosition(actors[i], 0),
                    s.views.getPosition(actors[i], 1)
                )
            );
        }
        for (uint256 i = 0; i < lps.length; i++) {
            h[actors.length + i] = bytes32(s.pool.balanceOf(lps[i]));
        }
    }

    function _checkFunds(bytes32[] memory before) internal {
        bytes32[] memory a = _snapFunds();
        for (uint256 i = 0; i < a.length; i++) {
            if (a[i] != before[i]) _flag("P7: a governor call changed trader or LP funds");
        }
    }

    function _drop(uint256 k) internal {
        pending[k] = pending[pending.length - 1];
        pending.pop();
    }

    function _actor(uint256 a) internal view returns (address) {
        return actors[a % actors.length];
    }

    function _flag(string memory what) internal {
        if (bytes(violation).length == 0) violation = what;
    }

    function _clamp(int256 v, int256 lo, int256 hi) internal pure returns (int256) {
        return v < lo ? lo : (v > hi ? hi : v);
    }
}

/// @notice Deploys the system and the handler; holds the property checks shared by the invariant suite and the
///         deterministic path test.
abstract contract PerpsInvariantBase is SablePerpsBase {
    PerpsHandler internal handler;
    address internal dave = makeAddr("dave");
    address internal lp2 = makeAddr("lp2");

    function setUp() public override {
        super.setUp();
        address[] memory actors = new address[](4);
        (actors[0], actors[1], actors[2], actors[3]) = (alice, bob, carol, dave);
        address[] memory lpList = new address[](2);
        (lpList[0], lpList[1]) = (lp, lp2);
        for (uint256 i = 0; i < 4; i++) {
            _mint(actors[i], 1e12);
            vm.prank(actors[i]);
            sats.approve(address(perps), type(uint256).max);
        }
        _mint(lp2, 1e11);
        vm.prank(lp2);
        sats.approve(address(pool), type(uint256).max);

        handler = new PerpsHandler(
            PerpsHandler.Sys(perps, views, oracle, pool, rc, sats, btcFeed, btcFeed2, stkFeed, stkFeed2, seq, gov),
            actors,
            lpList
        );
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](24);
        sel[0] = PerpsHandler.deposit.selector;
        sel[1] = PerpsHandler.withdraw.selector;
        sel[2] = PerpsHandler.requestIncrease.selector;
        sel[3] = PerpsHandler.requestIncrease.selector; // weighted
        sel[4] = PerpsHandler.requestDecrease.selector;
        sel[5] = PerpsHandler.cancelOrder.selector;
        sel[6] = PerpsHandler.executeOrder.selector;
        sel[7] = PerpsHandler.executeOrder.selector; // weighted
        sel[8] = PerpsHandler.liquidate.selector;
        sel[9] = PerpsHandler.pokeFunding.selector;
        sel[10] = PerpsHandler.strangerActs.selector;
        sel[11] = PerpsHandler.lpDeposit.selector;
        sel[12] = PerpsHandler.lpRequestWithdrawal.selector;
        sel[13] = PerpsHandler.lpClaim.selector;
        sel[14] = PerpsHandler.moveBtc.selector;
        sel[15] = PerpsHandler.moveStock.selector;
        sel[16] = PerpsHandler.gap.selector;
        sel[17] = PerpsHandler.diverge.selector;
        sel[18] = PerpsHandler.goStale.selector;
        sel[19] = PerpsHandler.passHours.selector;
        sel[20] = PerpsHandler.sequencer.selector;
        sel[21] = PerpsHandler.govMarketParams.selector;
        sel[22] = PerpsHandler.openNow.selector;
        sel[23] = PerpsHandler.openNow.selector; // weighted
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel}));
        bytes4[] memory sel2 = new bytes4[](3);
        sel2[0] = PerpsHandler.govGlobal.selector;
        sel2[1] = PerpsHandler.govCloseOnly.selector;
        sel2[2] = PerpsHandler.govClearBreaker.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel2}));
    }

    function _actors() internal view returns (address[] memory a) {
        a = new address[](4);
        (a[0], a[1], a[2], a[3]) = (alice, bob, carol, dave);
    }

    /// No property violation was observed inside any handler action (P2, P3, P4, P6, P7, P9).
    function checkNoLatchedViolation() public view {
        assertEq(handler.violation(), "");
    }

    /// P1 solvency: every trader's collateral (net of the funding / borrow it owes, plus the funding it is owed)
    /// and every capped profit (reserve) plus everything LPs can claim are covered by the two contracts' sats.
    function checkP1Solvency() public view {
        address[] memory a = _actors();
        uint256 claims = _escrow() + pool.insuranceAssets();
        uint256 ta = pool.totalAssets();
        uint256 res = pool.reserved();
        claims += ta > res ? ta : res;
        for (uint256 i = 0; i < a.length; i++) {
            claims += perps.freeCollateral(a[i]);
            for (uint256 m = 0; m < 2; m++) {
                SablePerpsCalc.Position memory p = _pos(a[i], m);
                if (p.size == 0) continue;
                (, int256 f, uint256 b,,) = views.positionHealth(a[i], m);
                int256 net = int256(p.collateral) - f - int256(b);
                if (net > 0) claims += uint256(net);
            }
        }
        assertGe(sats.balanceOf(address(perps)) + sats.balanceOf(address(pool)), claims, "P1");
    }

    /// P1 custody: SablePerps holds exactly free + escrow + position collateral + the funding float; the pool
    /// holds at least its LP and insurance assets.
    function checkP1Custody() public view {
        address[] memory a = _actors();
        (uint256 free, uint256 posColl) = _traderBook(a);
        assertEq(
            int256(sats.balanceOf(address(perps))),
            int256(free + _escrow() + posColl) + perps.fundingFloat(),
            "perps custody"
        );
        assertGe(sats.balanceOf(address(pool)), pool.totalAssets() + pool.insuranceAssets(), "pool custody");
    }

    /// P3 bookkeeping: the side aggregates the pool values NAV with equal the sum of the positions.
    function checkP3Aggregates() public view {
        address[] memory a = _actors();
        IPerpsAggregates.MarketAggregate[] memory ms = perps.marketAggregates();
        for (uint256 m = 0; m < 2; m++) {
            uint256[2] memory size;
            uint256[2] memory coll;
            uint256[2] memory res;
            uint256 count;
            for (uint256 i = 0; i < a.length; i++) {
                SablePerpsCalc.Position memory p = _pos(a[i], m);
                if (p.size == 0) {
                    assertEq(p.collateral + p.reserve, 0, "empty position holds funds");
                    continue;
                }
                count++;
                uint256 side = p.isLong ? 0 : 1;
                size[side] += p.size;
                coll[side] += p.collateral;
                res[side] += p.reserve;
            }
            assertEq(ms[m].longSide.totalSize, size[0], "long size");
            assertEq(ms[m].shortSide.totalSize, size[1], "short size");
            assertEq(ms[m].longSide.collateral, coll[0], "long collateral");
            assertEq(ms[m].shortSide.collateral, coll[1], "short collateral");
            assertEq(ms[m].longSide.reserve, res[0], "long reserve");
            assertEq(ms[m].shortSide.reserve, res[1], "short reserve");
            count;
        }
        uint256 reserves;
        for (uint256 m = 0; m < 2; m++) {
            reserves += ms[m].longSide.reserve + ms[m].shortSide.reserve;
        }
        assertEq(pool.reserved(), reserves, "pool.reserved == sum of position reserves");
        uint256 open;
        for (uint256 i = 0; i < a.length; i++) {
            open += perps.openPositionCount(a[i]);
        }
        assertEq(perps.totalOpenPositions(), open, "open position count");
    }

    /// P5: funding is zero-sum. The float equals settled funding (payers +, receivers -) minus uncovered
    /// shortfalls minus what was sent to the pool; with no position open everything (incl. dust) went to the pool
    /// and the pool got at least its exact imbalance share.
    function checkP5Funding() public view {
        assertEq(
            perps.fundingFloat(),
            handler.ghostSettledFunding() - int256(handler.ghostUncovered()) - int256(perps.fundingSentToPool()),
            "funding ledger"
        );
        if (perps.totalOpenPositions() == 0) {
            assertEq(perps.fundingFloat(), 0, "no positions -> float flushed");
            if (handler.ghostUncovered() == 0) {
                assertGe(perps.fundingSentToPool() * 1e36, uint256(perps.poolFundingE36()), "pool share");
            }
        }
    }

    /// P8: LP and insurance assets move only through deposits, claims, trader losses, fees, funding, borrow,
    /// liquidations, profits and bad debt (the pool's event ledger reconciles exactly).
    function checkP8NavLedger() public view {
        assertEq(int256(pool.totalAssets()), handler.ghostTotalAssets(), "LP assets ledger");
        assertEq(int256(pool.insuranceAssets()), handler.ghostInsurance(), "insurance ledger");
    }

    /// P2 (global form): reserves never exceed what the pool can pay.
    function checkP2ReservedCovered() public view {
        assertLe(pool.reserved(), pool.totalAssets() + pool.insuranceAssets(), "reserved <= pool assets");
    }
}

/// @notice Invariants P1-P9 of docs/perps-integration.md section 7 / build prompt section 9.
///         Default profile: 256 runs x depth 64; `FOUNDRY_PROFILE=ci`: 512 x 128.
contract SablePerpsInvariantTest is PerpsInvariantBase {
    /// P2 (in-action), P3 (in-action), P4, P6, P7, P9: no violation latched by any handler action.
    function invariant_P2_P3_P4_P6_P7_P9_noLatchedViolation() public view {
        checkNoLatchedViolation();
    }

    function invariant_P1_solvency() public view {
        checkP1Solvency();
    }

    function invariant_P1_custody() public view {
        checkP1Custody();
    }

    function invariant_P2_reservedCovered() public view {
        checkP2ReservedCovered();
    }

    function invariant_P3_aggregatesMatchPositions() public view {
        checkP3Aggregates();
    }

    function invariant_P5_funding() public view {
        checkP5Funding();
    }

    function invariant_P8_navLedger() public view {
        checkP8NavLedger();
    }

    function afterInvariant() external view {
        // keeps the run summary visible with -vv
        handler.opens();
    }

    function invariant_callSummary() public {
        emit log_named_uint("opens", handler.opens());
        emit log_named_uint("closes", handler.closes());
        emit log_named_uint("partial decreases", handler.decreases());
        emit log_named_uint("cancels", handler.cancels());
        emit log_named_uint("liquidations", handler.liquidations());
        emit log_named_uint("liquidations with bad debt", handler.badDebts());
        emit log_named_uint("pending orders", handler.pendingCount());
    }
}

/// @notice Deterministic walk through the handler: shows the actions reach opens, closes, cancels and
///         liquidations (so the invariant runs above are not vacuous), with no latched violation.
contract SablePerpsHandlerPathsTest is PerpsInvariantBase {
    function test_handler_reachesEveryPath() public {
        // opens on both markets and sides, high leverage
        for (uint256 i = 0; i < 4; i++) {
            handler.openNow(i, 0, i % 2 == 0, 50_000e18 + i * 1e21, 18);
            handler.openNow(i, 1, i % 2 == 1, 50e18, 4);
        }
        assertGt(handler.opens(), 6, "opens");
        // a 9% fall in a few steps (below the breaker) makes the 18x BTC longs liquidatable
        handler.moveBtc(-300, 10);
        handler.moveBtc(-300, 10);
        handler.moveBtc(-300, 10);
        for (uint256 i = 0; i < 4; i++) {
            handler.liquidate(i, 0);
        }
        assertGt(handler.liquidations(), 0, "liquidations");
        // decreases and closes
        for (uint256 i = 0; i < 4; i++) {
            handler.requestDecrease(i, 1, 100, 1, 1);
        }
        for (uint256 i = 0; i < 4; i++) {
            handler.executeOrder(0, 1);
        }
        assertGt(handler.closes(), 0, "closes");
        // stale, gap, sequencer, governor, LP flows
        handler.requestIncrease(0, 0, true, 1e22, 10, 1);
        handler.goStale(3 hours);
        handler.executeOrder(0, 4); // expired
        handler.gap(0, true, 2000);
        handler.sequencer(0);
        handler.pokeFunding(0);
        handler.sequencer(1);
        handler.govGlobal(0, 1e12);
        handler.govMarketParams(0, 5, 100, 20, 1e26);
        handler.govCloseOnly(1, 0);
        handler.lpDeposit(1, 1e9);
        handler.lpRequestWithdrawal(1, 10);
        handler.passHours(30 hours);
        handler.lpClaim(0);
        handler.strangerActs(0);
        assertGt(handler.cancels(), 0, "cancels");
        assertEq(handler.violation(), "");
        checkNoLatchedViolation();
        checkP1Solvency();
        checkP1Custody();
        checkP2ReservedCovered();
        checkP3Aggregates();
        checkP5Funding();
        checkP8NavLedger();
    }
}
