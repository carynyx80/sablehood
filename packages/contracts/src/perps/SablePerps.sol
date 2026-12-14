// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PqGuard} from "../core/PqGuard.sol";
import {IWotsVerifier} from "../interfaces/IWotsVerifier.sol";
import {PerpsMath} from "./PerpsMath.sol";
import {SablePerpsCalc} from "./SablePerpsCalc.sol";
import {ISablePool} from "./interfaces/ISablePool.sol";
import {ISableOracle} from "./interfaces/ISableOracle.sol";
import {ISableRiskConfig} from "./interfaces/ISableRiskConfig.sol";
import {IPerpsAggregates} from "./interfaces/IPerpsAggregates.sol";

/// @title SablePerps
/// @notice Sats-margined perpetuals (build prompt 7.2-7.4). One margin account per wallet holding free collateral,
///         and one isolated position per market. Orders are two-step: `requestOrder` escrows collateral and an
///         execution fee; a keeper's `executeOrder` executes only with an oracle round strictly newer than the request
///         and within maxExecutionDelay. LPs in SablePool are the counterparty; every position reserves its capped
///         maximum payout (maxProfitMultiple x collateral) in the pool. Margin accounts can opt into quantum mode
///         (PqGuard, section 4.2): collateral then leaves only with wallet + WOTS+ (`withdrawCollateral` with a key)
///         or through the 14-day wallet-only exit, which needs no open positions and closes the account for good.
///
/// Custody (sats is the only collateral token). This contract's balance always equals
///   Σ free collateral + Σ order escrow + Σ position collateral + fundingFloat,
/// fundingFloat being the signed funding ledger (paid by payers - received by receivers - sent to the pool). The pool
/// is owed the exact funding imbalance Σ (OI_long - OI_short) * dF / 1e36 (floored), and all rounding dust once no
/// position is open; it is paid only out of a positive float (P5). Funding a closing position cannot pay is covered
/// by the pool's bad-debt cover (insurance first).
///
/// Gating (P9, docs/perps-integration.md 3): open/increase needs status Open; decrease/close and collateral top-ups
/// need status != Frozen; liquidation needs `liquidationsAllowed`; pokeFunding needs status != Frozen. Depositing
/// and withdrawing free collateral never needs a price.
///
/// The pure settlement/risk computation lives in the stateless SablePerpsCalc (called with STATICCALL) because the
/// whole logic does not fit EIP-170 in one contract. All state and every token transfer are here.
contract SablePerps is PqGuard, ReentrancyGuard, IPerpsAggregates {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    bytes32 public constant MARGIN_WITHDRAW_TAG = keccak256("sablehold/v1/margin-withdraw");
    bytes32 public constant MARGIN_ROTATE_TAG = keccak256("sablehold/v1/margin-rotate");
    bytes32 public constant MARGIN_CANCEL_TAG = keccak256("sablehold/v1/margin-cancel");

    enum OrderKind {
        MarketIncrease,
        MarketDecrease
    }

    struct Order {
        address account;
        uint64 requestTime;
        uint32 market;
        bool isLong;
        OrderKind kind;
        uint256 sizeDelta;
        uint256 collateralDelta; // increase: escrowed sats added to the position; decrease: sats moved to free
        uint256 acceptablePrice; // increase long / decrease short: max price; increase short / decrease long: min
        uint256 executionFee; // escrowed sats paid to the executing keeper (refunded on owner cancel)
    }

    struct MarketState {
        int256 fundingIndex;
        uint256 borrowIndex;
        uint64 lastAccrual;
        bool inverse;
        SideAggregate longSide;
        SideAggregate shortSide;
    }

    IERC20 public immutable sats;
    ISablePool public immutable pool;
    ISableOracle public immutable oracle;
    ISableRiskConfig public immutable riskConfig;
    SablePerpsCalc public immutable calc;
    address public immutable feeCollector;
    /// Minimum execution fee per order in sats (anti-dust; deploy-time input).
    uint256 public immutable minExecutionFee;

    mapping(address => uint256) public freeCollateral;
    mapping(address => uint256) public openPositionCount;
    mapping(address => uint256) public pendingOrderCount;
    mapping(address => mapping(uint256 => SablePerpsCalc.Position)) public positions;
    mapping(uint256 => Order) public orders;
    mapping(uint256 => MarketState) public markets;
    /// account => market => (block.number << 128 | notional sats opened in that block)
    mapping(address => mapping(uint256 => uint256)) internal _blockNotional;

    uint256 public nextOrderId;
    uint256 public totalOpenPositions;
    /// Signed funding ledger in sats (see contract notes).
    int256 public fundingFloat;
    /// Σ over accruals of (OI_long - OI_short) * dF, exact (sats * 1e36): the pool's funding share.
    int256 public poolFundingE36;
    /// Funding sats sent to the pool so far.
    uint256 public fundingSentToPool;

    event CollateralDeposited(address indexed account, uint256 amount);
    event CollateralWithdrawn(address indexed account, address indexed to, uint256 amount, bool withKey, uint32 leaf);
    event OrderRequested(
        uint256 indexed id,
        address indexed account,
        uint256 indexed market,
        OrderKind kind,
        bool isLong,
        uint256 sizeDelta,
        uint256 collateralDelta,
        uint256 acceptablePrice,
        uint256 executionFee
    );
    event OrderExecuted(uint256 indexed id, address indexed keeper, uint256 price);
    event OrderCancelled(uint256 indexed id, address indexed by, SablePerpsCalc.CancelReason reason);
    event PositionOpened(
        address indexed account,
        uint256 indexed market,
        bool isLong,
        uint256 size,
        uint256 entry,
        uint256 collateral,
        uint256 reserve,
        uint256 fee
    );
    event PositionIncreased(
        address indexed account,
        uint256 indexed market,
        uint256 sizeDelta,
        uint256 price,
        uint256 size,
        uint256 entry,
        uint256 collateral,
        uint256 reserve,
        uint256 fee
    );
    event PositionDecreased(
        address indexed account,
        uint256 indexed market,
        uint256 sizeDelta,
        uint256 price,
        int256 pnl,
        uint256 fee,
        uint256 payout,
        uint256 size,
        uint256 collateral,
        uint256 reserve
    );
    event PositionClosed(
        address indexed account, uint256 indexed market, uint256 price, int256 pnl, uint256 fee, uint256 payout
    );
    event PositionSettled(address indexed account, uint256 indexed market, int256 funding, uint256 borrow);
    event Liquidated(
        address indexed account,
        uint256 indexed market,
        address indexed liquidator,
        uint256 price,
        uint256 size,
        int256 pnl,
        uint256 liquidatorReward,
        uint256 toPool,
        uint256 badDebt
    );
    event FundingUpdated(uint256 indexed market, int256 rate, int256 fundingIndex, uint256 borrowIndex);
    event FundingToPool(uint256 amount);
    event FundingShortfall(address indexed account, uint256 indexed market, uint256 shortfall, uint256 covered);
    event ExitPayout(address indexed account, address indexed to, uint256 amount, bool ok);

    error ZeroAmount();
    error InsufficientFreeCollateral(uint256 available, uint256 needed);
    error QuantumModeOn();
    error ExecutionFeeTooLow(uint256 minFee);
    error EmptyOrder();
    error SideMismatch();
    error NoOpenPosition();
    error BelowMinSize(uint256 minSize);
    error UnknownOrder(uint256 id);
    error NotOrderOwner();
    error OrderNotYetExecutable(uint256 id);
    error NotLiquidatable();
    error LiquidationsPaused(uint256 market);
    error MarketFrozen(uint256 market);
    error AssetMismatch();
    error OpenPositions(uint256 count);
    error PendingOrders(uint256 count);

    constructor(
        IERC20 sats_,
        ISablePool pool_,
        ISableOracle oracle_,
        ISableRiskConfig riskConfig_,
        SablePerpsCalc calc_,
        address feeCollector_,
        IWotsVerifier verifier_,
        uint256 minExecutionFee_
    ) PqGuard(verifier_, MARGIN_WITHDRAW_TAG, MARGIN_ROTATE_TAG, MARGIN_CANCEL_TAG) {
        if (
            address(sats_) == address(0) || address(pool_) == address(0) || address(oracle_) == address(0)
                || address(riskConfig_) == address(0) || address(calc_) == address(0) || feeCollector_ == address(0)
        ) revert ZeroAddress();
        if (pool_.asset() != address(sats_)) revert AssetMismatch();
        sats = sats_;
        pool = pool_;
        oracle = oracle_;
        riskConfig = riskConfig_;
        calc = calc_;
        feeCollector = feeCollector_;
        minExecutionFee = minExecutionFee_;
    }

    // =========================================================================================== collateral

    /// @notice Deposits `amount` sats into the caller's own margin account (a closed account cannot deposit).
    function depositCollateral(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (closed[msg.sender]) revert AccountClosed();
        freeCollateral[msg.sender] += amount;
        sats.safeTransferFrom(msg.sender, address(this), amount);
        emit CollateralDeposited(msg.sender, amount);
    }

    /// @notice Wallet-only withdrawal of free collateral. Refused in quantum mode (use the keyed overload).
    function withdrawCollateral(address to, uint256 amount) external nonReentrant {
        if (rootOf[msg.sender] != bytes32(0)) revert QuantumModeOn();
        _debitFree(msg.sender, to, amount);
        sats.safeTransfer(to, amount);
        emit CollateralWithdrawn(msg.sender, to, amount, false, 0);
    }

    /// @notice Quantum-mode withdrawal of free collateral: wallet + WOTS+ one-time signature over
    ///         marginWithdrawDigest(msg.sender, sats, to, amount, leaf). Any `to`.
    function withdrawCollateral(address to, uint256 amount, uint32 leaf, bytes calldata sig) external nonReentrant {
        bytes32 root = _requireRoot(msg.sender);
        _debitFree(msg.sender, to, amount);
        _consume(root, leaf, _withdrawDigest(msg.sender, root, address(sats), to, amount, leaf), sig, ACTION_WITHDRAW);
        sats.safeTransfer(to, amount);
        emit CollateralWithdrawn(msg.sender, to, amount, true, leaf);
    }

    function _debitFree(address account, address to, uint256 amount) internal {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 free = freeCollateral[account];
        if (free < amount) revert InsufficientFreeCollateral(free, amount);
        freeCollateral[account] = free - amount;
    }

    // =========================================================================================== quantum mode

    /// @notice Turns quantum mode on for the caller's margin account. It cannot be turned off, only rotated.
    function setRoot(bytes32 root) external nonReentrant {
        _setRoot(msg.sender, root);
    }

    /// @notice Rotates the margin root: both trees sign marginRotateDigest(msg.sender, oldRoot, newRoot). Clears a
    ///         pending exit; the old root is retired forever.
    function rotateRoot(bytes32 newRoot, uint32 oldLeaf, bytes calldata oldSig, uint32 newLeaf, bytes calldata newSig)
        external
        nonReentrant
    {
        _rotateRoot(msg.sender, newRoot, oldLeaf, oldSig, newLeaf, newSig);
    }

    /// @notice Starts the 14-day wallet-only margin exit (quantum mode only). Executable for 7 days after unlock.
    function requestExit(address to) external nonReentrant returns (uint64 nonce) {
        return _requestExit(msg.sender, to);
    }

    /// @notice Cancels `account`'s pending exit; callable by anyone holding a one-time signature over
    ///         marginCancelDigest(account, nonce).
    function cancelExit(address account, uint64 nonce, uint32 leaf, bytes calldata sig)
        external
        nonReentrant
        returns (bool wasPending)
    {
        return _cancelExit(account, nonce, leaf, sig);
    }

    /// @notice Executes the caller's unlocked exit. Needs no open positions and no pending orders; pays out all
    ///         free collateral and closes the margin account permanently (its root is retired).
    function executeExit() external nonReentrant {
        _executeExit(msg.sender);
    }

    function _beforeExitExecute(address account, Exit memory) internal view override {
        uint256 n = openPositionCount[account];
        if (n != 0) revert OpenPositions(n);
        n = pendingOrderCount[account];
        if (n != 0) revert PendingOrders(n);
    }

    /// Best effort: a failed transfer keeps the balance, which the closed (root-less) account's wallet can then take
    /// with the wallet-only withdrawal, like the vault's claimClosed. A closed account cannot deposit, trade or
    /// set a root again, so nothing else can ever reach that path.
    function _payOutExit(address account, address to) internal override {
        uint256 amount = freeCollateral[account];
        if (amount == 0) return;
        freeCollateral[account] = 0;
        bool ok;
        try sats.transfer(to, amount) returns (bool success) {
            ok = success;
        } catch {}
        if (!ok) freeCollateral[account] = amount;
        emit ExitPayout(account, to, amount, ok);
    }

    // =========================================================================================== orders

    /// @notice Requests a market increase (open, add size and/or collateral) or decrease (reduce, close, remove
    ///         collateral) order. Escrows the execution fee, and for an increase the collateral, from free collateral.
    function requestOrder(
        uint256 market,
        bool isLong,
        uint256 sizeDelta,
        uint256 collateralDelta,
        uint256 acceptablePrice,
        uint256 executionFee,
        OrderKind kind
    ) external nonReentrant returns (uint256 id) {
        if (closed[msg.sender]) revert AccountClosed();
        if (executionFee < minExecutionFee) revert ExecutionFeeTooLow(minExecutionFee);
        if (sizeDelta == 0 && collateralDelta == 0) revert EmptyOrder();
        uint256 minSize = calc.minSize(market);
        SablePerpsCalc.Position storage pos = positions[msg.sender][market];
        if (pos.size != 0 && pos.isLong != isLong) revert SideMismatch();
        uint256 escrow = executionFee;
        if (kind == OrderKind.MarketIncrease) {
            if (sizeDelta != 0 && sizeDelta < minSize) revert BelowMinSize(minSize);
            if (sizeDelta == 0 && pos.size == 0) revert NoOpenPosition();
            escrow += collateralDelta;
        } else if (pos.size == 0) {
            revert NoOpenPosition();
        }
        uint256 free = freeCollateral[msg.sender];
        if (free < escrow) revert InsufficientFreeCollateral(free, escrow);
        freeCollateral[msg.sender] = free - escrow;

        id = nextOrderId++;
        orders[id] = Order({
            account: msg.sender,
            requestTime: uint64(block.timestamp),
            market: market.toUint32(),
            isLong: isLong,
            kind: kind,
            sizeDelta: sizeDelta,
            collateralDelta: collateralDelta,
            acceptablePrice: acceptablePrice,
            executionFee: executionFee
        });
        pendingOrderCount[msg.sender]++;
        emit OrderRequested(
            id, msg.sender, market, kind, isLong, sizeDelta, collateralDelta, acceptablePrice, executionFee
        );
    }

    /// @notice The owner cancels a pending order; escrowed collateral and execution fee return to free collateral.
    function cancelOrder(uint256 id) external nonReentrant {
        Order memory o = orders[id];
        if (o.account == address(0)) revert UnknownOrder(id);
        if (o.account != msg.sender) revert NotOrderOwner();
        delete orders[id];
        pendingOrderCount[msg.sender]--;
        freeCollateral[msg.sender] += o.executionFee + (o.kind == OrderKind.MarketIncrease ? o.collateralDelta : 0);
        emit OrderCancelled(id, msg.sender, SablePerpsCalc.CancelReason.ByOwner);
    }

    /// @notice Keeper execution. Needs an oracle round with requestTime < updatedAt <= requestTime +
    ///         maxExecutionDelay (`oracle.executionCheck`) and reverts while there is none yet (so a same-block
    ///         execution, or one with an older round, always fails). An expired order, a frozen market, a price
    ///         outside acceptablePrice or a failed risk check cancels the order (escrowed collateral back to free
    ///         collateral). The execution fee goes to the caller whenever the call does not revert.
    function executeOrder(uint256 id) external nonReentrant {
        Order memory o = orders[id];
        if (o.account == address(0)) revert UnknownOrder(id);
        _updatePrice(o.market);
        (ISableOracle.ExecutionCheck chk, ISableOracle.PriceData memory pd) =
            oracle.executionCheck(o.market, o.requestTime);
        if (chk == ISableOracle.ExecutionCheck.NotYetFresh) revert OrderNotYetExecutable(id);
        delete orders[id];
        pendingOrderCount[o.account]--;

        SablePerpsCalc.CancelReason r;
        if (chk == ISableOracle.ExecutionCheck.Expired) {
            r = SablePerpsCalc.CancelReason.Expired;
        } else if (pd.status == ISableOracle.MarketStatus.Frozen) {
            r = SablePerpsCalc.CancelReason.MarketFrozen;
        } else if (!_acceptable(o, pd.price)) {
            r = SablePerpsCalc.CancelReason.PriceOutsideAcceptable;
        } else if (o.kind == OrderKind.MarketIncrease) {
            r = _increase(o, pd);
        } else {
            r = _decrease(o, pd);
        }

        if (r == SablePerpsCalc.CancelReason.None) {
            emit OrderExecuted(id, msg.sender, pd.price);
        } else {
            if (o.kind == OrderKind.MarketIncrease) freeCollateral[o.account] += o.collateralDelta;
            emit OrderCancelled(id, msg.sender, r);
        }
        if (o.executionFee != 0) sats.safeTransfer(msg.sender, o.executionFee);
    }

    function _acceptable(Order memory o, uint256 price) internal pure returns (bool) {
        // Increase long / decrease short trade worse at a higher price: acceptablePrice is a maximum.
        bool isMax = o.isLong == (o.kind == OrderKind.MarketIncrease);
        return isMax ? price <= o.acceptablePrice : price >= o.acceptablePrice;
    }

    function _increase(Order memory o, ISableOracle.PriceData memory pd)
        internal
        returns (SablePerpsCalc.CancelReason)
    {
        SablePerpsCalc.Position memory old = positions[o.account][o.market];
        if (old.size == 0 ? o.sizeDelta == 0 : old.isLong != o.isLong) return SablePerpsCalc.CancelReason.NoPosition;
        if (o.sizeDelta != 0 && pd.status != ISableOracle.MarketStatus.Open) {
            return SablePerpsCalc.CancelReason.MarketNotOpen;
        }
        (SablePerpsCalc.MarketIn memory m, MarketState storage ms) = _market(o.market, pd.price);
        uint256 packed = _blockNotional[o.account][o.market];
        SablePerpsCalc.IncreaseOut memory r = calc.increase(
            m,
            old,
            SablePerpsCalc.IncreaseArgs({
                isLong: o.isLong,
                sizeDelta: o.sizeDelta,
                collateralDelta: o.collateralDelta,
                singleSource: pd.singleSource,
                sideOI: o.isLong ? ms.longSide.totalSize : ms.shortSide.totalSize,
                blockUsed: packed >> 128 == block.number ? uint128(packed) : 0
            })
        );
        if (r.reason != SablePerpsCalc.CancelReason.None) return r.reason;

        _updateSide(ms, old, r.nw, r.flow);
        positions[o.account][o.market] = r.nw;
        if (o.sizeDelta != 0) _blockNotional[o.account][o.market] = (block.number << 128) | r.blockUsed;
        if (old.size == 0) {
            openPositionCount[o.account]++;
            totalOpenPositions++;
        }
        if (r.reserveAdd != 0) pool.reserve(r.reserveAdd);
        _applyFlows(o.account, o.market, r.flow);
        if (old.size == 0) {
            emit PositionOpened(
                o.account, o.market, o.isLong, r.nw.size, r.nw.entry, r.nw.collateral, r.nw.reserve, r.flow.feePaid
            );
        } else {
            emit PositionIncreased(
                o.account,
                o.market,
                o.sizeDelta,
                pd.price,
                r.nw.size,
                r.nw.entry,
                r.nw.collateral,
                r.nw.reserve,
                r.flow.feePaid
            );
        }
        return SablePerpsCalc.CancelReason.None;
    }

    function _decrease(Order memory o, ISableOracle.PriceData memory pd)
        internal
        returns (SablePerpsCalc.CancelReason)
    {
        SablePerpsCalc.Position memory old = positions[o.account][o.market];
        if (old.size == 0 || old.isLong != o.isLong) return SablePerpsCalc.CancelReason.NoPosition;
        (SablePerpsCalc.MarketIn memory m, MarketState storage ms) = _market(o.market, pd.price);
        SablePerpsCalc.DecreaseOut memory r = calc.decrease(m, old, o.sizeDelta, o.collateralDelta);
        if (r.reason != SablePerpsCalc.CancelReason.None) return r.reason;

        _updateSide(ms, old, r.nw, r.flow);
        if (r.nw.size == 0) {
            delete positions[o.account][o.market];
            openPositionCount[o.account]--;
            totalOpenPositions--;
        } else {
            positions[o.account][o.market] = r.nw;
        }
        freeCollateral[o.account] += r.payout;
        _applyFlows(o.account, o.market, r.flow);
        if (r.nw.size == 0) {
            emit PositionClosed(o.account, o.market, pd.price, r.flow.profit, r.flow.feePaid, r.payout);
        } else {
            emit PositionDecreased(
                o.account,
                o.market,
                r.sizeDelta,
                pd.price,
                r.flow.profit,
                r.flow.feePaid,
                r.payout,
                r.nw.size,
                r.nw.collateral,
                r.nw.reserve
            );
        }
        return SablePerpsCalc.CancelReason.None;
    }

    // =========================================================================================== liquidation

    /// @notice Liquidates `account`'s position in `market` at the oracle price iff its equity is below maintenance
    ///         (PerpsMath.positionHealth, P4). The caller receives min(liqFee, remaining equity); the rest goes to
    ///         the pool. Funding the position cannot pay is covered by the pool (insurance first).
    function liquidate(address account, uint256 market) external nonReentrant {
        SablePerpsCalc.Position memory old = positions[account][market];
        if (old.size == 0) revert NoOpenPosition();
        ISableOracle.PriceData memory pd = _updatePrice(market);
        if (!pd.liquidationsAllowed) revert LiquidationsPaused(market);
        (SablePerpsCalc.MarketIn memory m, MarketState storage ms) = _market(market, pd.price);
        SablePerpsCalc.LiquidationOut memory r = calc.liquidation(m, old);
        if (!r.liquidatable) revert NotLiquidatable();

        SablePerpsCalc.Position memory nw;
        _updateSide(ms, old, nw, r.flow);
        delete positions[account][market];
        openPositionCount[account]--;
        totalOpenPositions--;
        _applyFlows(account, market, r.flow);
        if (r.liquidatorReward != 0) sats.safeTransfer(msg.sender, r.liquidatorReward);
        emit Liquidated(
            account, market, msg.sender, pd.price, old.size, r.pnl, r.liquidatorReward, r.flow.toPoolLiq, r.badDebt
        );
    }

    // =========================================================================================== funding

    /// @notice Advances the market's funding and borrow indices and sends the pool its due funding share.
    function pokeFunding(uint256 market) external nonReentrant {
        ISableOracle.PriceData memory pd = _updatePrice(market);
        if (pd.status == ISableOracle.MarketStatus.Frozen) revert MarketFrozen(market);
        _market(market, pd.price);
        _flushFunding();
    }

    /// Accrues the market to now at `price` (skew before the action) and returns the calc inputs.
    function _market(uint256 market, uint256 price)
        internal
        returns (SablePerpsCalc.MarketIn memory m, MarketState storage ms)
    {
        ms = markets[market];
        uint256 last = ms.lastAccrual;
        if (last == 0) ms.inverse = riskConfig.isInverse(market);
        m = SablePerpsCalc.MarketIn({
            id: market,
            inverse: ms.inverse,
            price: price,
            skew: _skew(ms),
            fundingIndex: ms.fundingIndex,
            borrowIndex: ms.borrowIndex
        });
        if (last != 0 && last != block.timestamp) {
            (int256 rate, int256 dF, uint256 dB) = calc.indexDeltas(m, block.timestamp - last);
            m.fundingIndex += dF;
            m.borrowIndex += dB;
            ms.fundingIndex = m.fundingIndex;
            ms.borrowIndex = m.borrowIndex;
            poolFundingE36 += m.skew * dF;
            emit FundingUpdated(market, rate, m.fundingIndex, m.borrowIndex);
        }
        ms.lastAccrual = uint64(block.timestamp);
    }

    /// Sends the pool its funding share out of a positive float: the floored exact imbalance, or the whole float
    /// (rounding dust included) once no position is open.
    function _flushFunding() internal {
        int256 float_ = fundingFloat;
        if (float_ <= 0) return;
        uint256 owedTotal = poolFundingE36 > 0 ? uint256(poolFundingE36) / PerpsMath.E36 : 0;
        uint256 due = owedTotal > fundingSentToPool ? owedTotal - fundingSentToPool : 0;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 amount = totalOpenPositions == 0 ? uint256(float_) : Math.min(due, uint256(float_)); // float_ > 0
        if (amount == 0) return;
        fundingFloat = float_ - amount.toInt256();
        fundingSentToPool += amount;
        sats.safeTransfer(address(pool), amount);
        _inflow(ISablePool.InflowKind.Funding, amount, 0);
        emit FundingToPool(amount);
    }

    // =========================================================================================== internals

    function _updatePrice(uint256 market) internal returns (ISableOracle.PriceData memory) {
        return oracle.updatePrice(market);
    }

    function _inflow(ISablePool.InflowKind kind, uint256 toLp, uint256 toInsurance) internal {
        pool.recordInflow(kind, toLp, toInsurance);
    }

    function _skew(MarketState storage ms) internal view returns (int256) {
        return ms.longSide.totalSize.toInt256() - ms.shortSide.totalSize.toInt256();
    }

    /// Executes a settlement's cash flows: pool profit/release, funding float (+ shortfall cover), pool inflows by
    /// kind, protocol fee share to the FeeCollector.
    function _applyFlows(address account, uint256 market, SablePerpsCalc.Flow memory fl) internal {
        if (fl.funding != 0 || fl.borrow != 0) emit PositionSettled(account, market, fl.funding, fl.borrow);
        if (fl.profit > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pool.payProfit(fl.release, uint256(fl.profit)); // profit > 0
        } else if (fl.release != 0) {
            pool.release(fl.release);
        }
        fundingFloat += fl.funding;
        if (fl.shortfall != 0) {
            (uint256 fromInsurance, uint256 fromLp) = pool.coverBadDebt(fl.shortfall);
            uint256 covered = fromInsurance + fromLp;
            fundingFloat -= (fl.shortfall - covered).toInt256();
            emit FundingShortfall(account, market, fl.shortfall, covered);
        }
        (uint256 lp, uint256 ins, uint256 prot) = PerpsMath.feeSplit(fl.feePaid);
        uint256 total = fl.lossPaid + fl.borrowPaid + lp + ins + fl.toPoolLiq;
        if (total != 0) {
            sats.safeTransfer(address(pool), total);
            if (fl.lossPaid != 0) _inflow(ISablePool.InflowKind.TraderLoss, fl.lossPaid, 0);
            if (fl.borrowPaid != 0) _inflow(ISablePool.InflowKind.Borrow, fl.borrowPaid, 0);
            if (lp + ins != 0) _inflow(ISablePool.InflowKind.TradingFees, lp, ins);
            if (fl.toPoolLiq != 0) _inflow(ISablePool.InflowKind.Liquidation, fl.toPoolLiq, 0);
        }
        if (prot != 0) sats.safeTransfer(feeCollector, prot);
        if (totalOpenPositions == 0) _flushFunding();
    }

    function _updateSide(
        MarketState storage ms,
        SablePerpsCalc.Position memory old,
        SablePerpsCalc.Position memory nw,
        SablePerpsCalc.Flow memory fl
    ) internal {
        bool isLong = old.size != 0 ? old.isLong : nw.isLong;
        SideAggregate storage side = isLong ? ms.longSide : ms.shortSide;
        side.totalSize = side.totalSize - old.size + nw.size;
        side.entryAcc = side.entryAcc - fl.accOld + fl.accNew;
        side.collateral = side.collateral - old.collateral + nw.collateral;
        side.reserve = side.reserve - old.reserve + nw.reserve;
    }

    // =========================================================================================== views

    /// @inheritdoc IPerpsAggregates
    function marketAggregates() external view returns (MarketAggregate[] memory out) {
        uint256 n = riskConfig.marketCount();
        out = new MarketAggregate[](n);
        for (uint256 i = 0; i < n; i++) {
            MarketState storage ms = markets[i];
            out[i].inverse = ms.inverse;
            out[i].longSide = ms.longSide;
            out[i].shortSide = ms.shortSide;
            if (ms.longSide.totalSize != 0 || ms.shortSide.totalSize != 0) out[i].price = oracle.getPrice(i).price;
        }
    }
}
