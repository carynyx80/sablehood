# Perps integration guide (for the `SablePerps` author)

`SablePerps` (margin accounts, orders, liquidations; inherits `PqGuard`) sits on four contracts that already
exist and are tested in `packages/contracts/src/perps/`:

| Contract | File | Role |
|---|---|---|
| `PerpsMath` | `PerpsMath.sol` | Library: every formula of `packages/perps-ref/SPEC.md`, KAT-locked to Python and TS |
| `SableRiskConfig` | `SableRiskConfig.sol` | Bounded, governor-only parameters + market registry |
| `SableOracle` | `SableOracle.sol` | Normalised prices + market status (Open / CloseOnly / Frozen) |
| `SablePool` | `SablePool.sol` | LP pool, reserves, insurance tranche, bad-debt cover |
| `FeeCollector` | `FeeCollector.sol` | Holds the protocol fee share; `release()` to the governor-set recipient |

Interfaces to import: `src/perps/interfaces/{ISableRiskConfig,ISableOracle,ISablePool,IPerpsAggregates,IAggregatorV3}.sol`.
Separation rule (section 3): perps reference SableSats, the pool, the oracle and the risk config only.

## 1. Deployment and wiring

```
riskConfig = new SableRiskConfig(governor)                           // governor = SableGovernor
oracle     = new SableOracle(riskConfig, sequencerUptimeFeed)        // feed from V16, or address(0) if none exists
pool       = new SablePool(sats, riskConfig, lpName, lpSymbol)        // names from packages/config brand; symbol "sLP"
feeCollector = new FeeCollector(sats, governor, initialRecipient)     // recipient = token-side SableFeeRouter
calc       = new SablePerpsCalc(riskConfig, pool)                      // final wiring: section 9
perps      = new SablePerps(sats, pool, oracle, riskConfig, calc, feeCollector, verifier, minExecutionFee)
pool.setPerps(address(perps))                                         // same broadcast, by the pool deployer; one-shot
// via governor proposals afterwards:
riskConfig.addMarket(name, MarketParams, OracleConfig)                // feed addresses from V6/V13/V17 logs only
oracle.setCalendar(calendarId, sessions) / oracle.setHoliday(...)    // stock markets (V15)
```

No feed address is hard-coded anywhere; deploy scripts take them as inputs. `SableOracle.governor` is read from
`riskConfig.governor()` at construction.

## 2. Units (SPEC 1)

| | Linear `{TICKER}-BTC` | Inverse `BTC-USD` |
|---|---|---|
| size | token units × 1e18 | USD × 1e18 |
| price | sats × 1e18 per token | USD × 1e18 per BTC |
| collateral, pnl, fees | sats | sats |
| funding / borrow index | sats × 1e18 per 1e18 size | same |

`riskConfig.isInverse(marketId)` gives the `inverse` flag every `PerpsMath` call takes.

## 3. Oracle API

```solidity
ISableOracle.PriceData memory pd = oracle.updatePrice(marketId);   // permissionless; advances guards, emits events
ISableOracle.PriceData memory pd = oracle.getPrice(marketId);      // view; identical result without writing
(ISableOracle.ExecutionCheck chk, ISableOracle.PriceData memory pd) = oracle.executionCheck(marketId, requestTime);
```

`PriceData { price, updatedAt, roundId, status, reasons, singleSource, liquidationsAllowed }`.

Gate every action exactly like this (P9):

| Action | Allowed when |
|---|---|
| open / increase | `status == Open` |
| decrease / close (owner or keeper) | `status != Frozen` |
| liquidate | `liquidationsAllowed` (implies `status != Frozen`) |
| `pokeFunding` | `status != Frozen` (use `pd.price`) |
| deposit/withdraw collateral (no position change) | always (withdrawal health check needs `status != Frozen` if positions are open) |

Two-step orders: in `executeOrder`, call `oracle.updatePrice(m)` first (so the guards see the newest round),
then `executionCheck(m, order.requestTime)`:
`Ok` → execute at `pd.price` (then check `acceptablePrice`; outside it → cancel, refund collateral, pay execution
fee to the keeper); `NotYetFresh` → revert (keeper retries); `Expired` → cancel. `Ok` requires
`requestTime < updatedAt <= requestTime + maxExecutionDelaySec`, so same-block request/execute and execution
with an older round both fail.

Single-source markets (`pd.singleSource`): enforce **half** of `oiCapLong` / `oiCapShort` (V17).

Reason bits (`SableOracle.REASON_*`): CONFIG_CLOSE_ONLY, STALE, INVALID, DIVERGENCE, SECONDARY_UNAVAILABLE,
MARKET_CLOSED, SEQUENCER_DOWN, SEQUENCER_GRACE, CIRCUIT_BREAKER, GAP_PENDING, CORPORATE_ACTION, FROZEN_STALE,
NO_PRICE. Frozen = any of SEQUENCER_DOWN, FROZEN_STALE, NO_PRICE. Surface them on /trade as the status pill reason.

Price normalisation (linear): `price = a_stk · 10^d_btc · 1e8 · 1e18 · mNum / (a_btc · 10^d_stk · mDen)` with
`(mNum, mDen)` = `(1,1)` / `(m, 1e18)` / `(1e18, m)` for `MultiplierMode` None / Multiply / Divide and `m =
stockToken.uiMultiplier()`. Which mode applies to a real Stock Token feed is **V14**; pick it only after the
evidence is in `docs/verification-log.md`.

## 4. Risk config API

```solidity
ISableRiskConfig.MarketParams memory mp = riskConfig.marketParams(m);   // feeBps, maxLeverageX, mmrBps, skewScale, oiCaps, minSize, perBlockNotionalCapSats, ...
riskConfig.skewFeeCapBps(); riskConfig.maxProfitMultiple(); riskConfig.liqFeeBps();
riskConfig.fundingK(); riskConfig.fundingMaxRate(); riskConfig.borrowRateAtFullUtil();
riskConfig.maxExecutionDelaySec(); riskConfig.feeSplitBps();            // (6000, 1000, 3000), constants
```
Read parameters at use time (they can change by governance within bounds); store per-position only what the
formulas need (size, entry, collateral, reserve, funding/borrow index at entry).

## 5. Pool hooks (only `perps` may call)

| Call | When | Effect / checks |
|---|---|---|
| `pool.reserve(amount)` | open/increase or collateral add raises the position's max payout | `reserved += amount`; reverts `UtilisationExceeded` if `reserved·1e4 > totalAssets·maxUtilisationBps` (**P2**) |
| `pool.release(amount)` | close/decrease/liquidation with no profit, or collateral removal lowering max payout | `reserved -= amount` |
| `pool.payProfit(releaseAmount, profit)` | close/decrease with positive capped pnl | requires `profit <= releaseAmount <= reserved`; transfers `profit` sats to perps |
| `sats.transfer(pool, x)` then `pool.recordInflow(kind, toLp, toInsurance)` | fees (LP+insurance share), realised trader losses, funding imbalance + dust, borrow fees, liquidation remainder | books exactly what was transferred; reverts `UnaccountedInflow` otherwise |
| `pool.coverBadDebt(amount)` | a liquidation leaves obligations to other traders unpaid (see 6.4) | insurance first, then LP assets; transfers what it covers to perps; event reports any uncovered part |

`InflowKind`: `TradingFees`, `TraderLoss`, `Funding`, `Borrow`, `Liquidation` (ledger reconciliation, P8).

`IPerpsAggregates.marketAggregates()` must be implemented by SablePerps; the pool calls it in `nav()` on every
deposit and claim. Return one entry per market:
`{ inverse, price, longSide{totalSize, entryAcc, collateral, reserve}, shortSide{...} }` where `price` is the
last accepted oracle price (`oracle.getPrice(m).price`, 0 if none), and per side:
- `totalSize = Σ size`, `collateral = Σ collateral`, `reserve = Σ reserve`;
- `entryAcc = Σ PerpsMath.entryAcc(inverse, isLong, size, entry)` — on every size/entry change subtract the old
  contribution and add the new one (contributions are deterministic, so they cancel exactly).

Keep `marketAggregates()` cheap (it runs inside LP deposits/claims): store the aggregates, do not loop positions.

## 6. Recipes (all math from `PerpsMath`)

### 6.1 Accrue a market (every interaction, and `pokeFunding` at least hourly)
```
dt   = block.timestamp - lastAccrual[m]
rate = fundingRate(k, maxRate, skew, skewScale)                         // skew = OI_long - OI_short BEFORE this action
F[m] += fundingIndexDelta(inverse, rate, dt, pd.price)
bRate = borrowRate(borrowRateAtFullUtil, pool.reserved(), pool.totalAssets())
B[m] += borrowIndexDelta(inverse, bRate, dt, pd.price)
```
Pool's funding share: per market accumulate `poolFunding += fundingOwed(true, OI_long, dF) + fundingOwed(false, OI_short, dF)`
(≥ the exact imbalance; dust to pool, **P5**), and transfer + `recordInflow(Funding, ...)` when settled.

### 6.2 Open / increase (keeper `executeOrder`, status Open)
```
fundingDue = fundingOwed(isLong, size, F - pos.F0); borrowDue = borrowOwed(size, B - pos.B0)   // settle first
n   = notional(inverse, sizeDelta, price)
fee = skewFee(n, mp.feeBps, skewFeeCapBps, skewBefore, skewAfter, mp.skewScale).fee
(lp, ins, prot) = feeSplit(fee)            // lp+ins -> pool.recordInflow(TradingFees), prot -> feeCollector
checks: sizeDelta >= minSize; OI caps (halved if singleSource); per-block notional cap per account;
        withinLeverage(notional(inverse, newSize, price), collateralAfter, mp.maxLeverageX)
newReserve = maxPayoutReserve(collateralAfter, maxProfitMultiple); pool.reserve(newReserve - pos.reserve)
```
Average entry on increase is not part of the KAT-locked set: use `newEntry = (s0·e0 + Δ·p)/(s0+Δ)` (linear) or the
harmonic mean `(s0+Δ)/(s0/e0 + Δ/p)` (inverse), rounded up for longs and down for shorts (against the trader), and
add the formula to SPEC + KAT if adopted.

### 6.3 Decrease / close (status != Frozen)
```
p = pnl(inverse, isLong, sizeDelta, entry, price);  releaseShare = pos.reserve * sizeDelta / size (round up)
capped = cappedPnl(p, releaseShare)
capped > 0 : pool.payProfit(releaseShare, capped)
capped <= 0: transfer -capped to pool; pool.recordInflow(TraderLoss, -capped, 0); pool.release(releaseShare)
close fee  : tradeFee/skewFee on notional(inverse, sizeDelta, price), split as in 6.2
```

### 6.4 Liquidate (`liquidationsAllowed`)
```
h = positionHealth(inverse, isLong, size, entry, price, collateral, fundingDue, borrowDue, mp.feeBps, mp.mmrBps)
require(h.liquidatable)                                                   // P4
s = liquidationSplit(collateral, h.pnl, fundingDue, borrowDue, h.closeFee, h.notional, liqFeeBps)
s.feePaid -> feeSplit; s.liquidatorReward -> msg.sender; s.toPool -> pool.recordInflow(Liquidation, ...)
pool.release(pos.reserve)
if s.badDebt > 0: the shortfall that is owed to OTHER parties (funding receivers) is
   min(s.badDebt, max(fundingDue, 0)); call pool.coverBadDebt(that) so perps stays solvent (P1, P5).
   The rest of the bad debt is trading loss the pool simply never receives (already valued in NAV via the
   collateral cap) — emit it in the liquidation event for /pool.
```

### 6.5 Display / views
`liquidationPrice(inverse, isLong, size, entry, collateral - fundingDue - borrowDue, feeBps, mmrBps)`
(long: liquidatable at or below; short: at or above; 0 / `type(uint256).max` sentinels per SPEC 9.3). The TS
package `@sablehood/perps-math` returns identical integers for the UI.

## 7. Invariants and who enforces them

| # | Invariant | Enforced by |
|---|---|---|
| P1 | sats(perps) + sats(pool) ≥ Σ collateral + Σ reserves + LP-claimable | `SablePool` (reserve ≤ maxUtil·assets, profit ≤ released reserve, no admin path) + `SablePerps` (custody of collateral, `cappedPnl`, bad-debt cover) |
| P2 | reserved ≤ maxUtilisation × pool assets after every open | `SablePool.reserve` (reverts) |
| P3 | OI ≤ caps per market/side (half when single-source) | `SablePerps` using `marketParams` + `PriceData.singleSource` |
| P4 | liquidatable iff equity < maintenance | `SablePerps.liquidate` with `PerpsMath.positionHealth` (KAT-locked predicate) |
| P5 | Σ funding paid = Σ received + pool imbalance (dust to pool) | `PerpsMath.fundingOwed` rounding (payers ceil, receivers floor) + `SablePerps` routing the pool share via `recordInflow(Funding)` |
| P6 | only owner / keeper-for-owner / liquidator changes a position | `SablePerps` |
| P7 | no governor call lowers trader collateral or LP shares | `SablePool` (no owner/admin, perps set once by deployer), `SableRiskConfig` (bounded setters only), `SableOracle` (holds no funds), `FeeCollector` (governor changes only the recipient); test `SablePool.t.sol::test_P7_governorCannotDrain` |
| P8 | LP NAV changes only via trader PnL, fees, funding imbalance, borrow, bad debt | `SablePool` (only `deposit`, `claimWithdrawal`, `payProfit`, `recordInflow(kind)`, `coverBadDebt` move `totalAssets`; each emits an event) |
| P9 | close-only / frozen block exactly what they should | `SableOracle` status + `SablePerps` gating table in section 3 |

## 8. Errors and events the perps contract will see

- `ISablePool`: `NotPerps`, `UtilisationExceeded(reservedAfter, assets)`, `ReleaseExceedsReserved`,
  `ProfitExceedsRelease`, `InsufficientAssets`, `UnaccountedInflow`.
- `PerpsMath`: `PerpsMathZeroPrice`, `PerpsMathZeroSize`, `PerpsMathZeroSkewScale`, `PerpsMathMarginTooHigh`;
  out-of-domain inputs (> 2^96 sizes/prices) revert via checked math / `SafeCast`.
- `ISableRiskConfig.UnknownMarket(marketId)` for a bad market id.

## 9. SablePerps (final public API, for keepers, indexer and web)

Built in `wave2/perps` (see `docs/phases/perps-contract.md`). Three contracts, no proxies, no `delegatecall`:

| Contract | File | Role |
|---|---|---|
| `SablePerps` | `src/perps/SablePerps.sol` | All state, custody and token transfers; margin accounts (PqGuard quantum mode), orders, positions, liquidations, funding. Implements `IPerpsAggregates`. |
| `SablePerpsCalc` | `src/perps/SablePerpsCalc.sol` | Stateless settlement / risk computation (all math through `PerpsMath`), called by `SablePerps` with STATICCALL. Split out for EIP-170. Its `increase` / `decrease` / `liquidation` / `health` are also usable as off-chain quotes. |
| `SablePerpsViews` | `src/perps/SablePerpsViews.sol` | Read-only helpers: margin digests, struct getters, projected funding, position health. Holds nothing. |

Deployment: `script/DeployStage3.s.sol` (env-driven; see its header). Wiring:
`calc = new SablePerpsCalc(riskConfig, pool)`;
`perps = new SablePerps(sats, pool, oracle, riskConfig, calc, feeCollector, wotsVerifier, minExecutionFee)`;
`pool.setPerps(perps)`; `views = new SablePerpsViews(perps)`.

### 9.1 Types

```solidity
enum SablePerps.OrderKind { MarketIncrease, MarketDecrease }

struct SablePerps.Order {
    address account; uint64 requestTime; uint32 market; bool isLong; OrderKind kind;
    uint256 sizeDelta;        // size units (SPEC 1)
    uint256 collateralDelta;  // increase: sats escrowed and added to the position; decrease: sats moved out to free collateral
    uint256 acceptablePrice;  // increase long / decrease short: maximum; increase short / decrease long: minimum
    uint256 executionFee;     // sats escrowed, paid to the executing keeper
}

struct SablePerpsCalc.Position {
    uint256 size; uint256 entry; uint256 collateral; uint256 reserve;   // reserve = sats reserved in the pool (max payout)
    int256 fundingIndex; uint256 borrowIndex; bool isLong;              // indices at the last settlement
}

struct SablePerps.MarketState {
    int256 fundingIndex; uint256 borrowIndex; uint64 lastAccrual; bool inverse;
    IPerpsAggregates.SideAggregate longSide; IPerpsAggregates.SideAggregate shortSide;
}

enum SablePerpsCalc.CancelReason {   // OrderCancelled.reason (uint8 on the wire)
    None /*0, never emitted*/, ByOwner /*1*/, Expired /*2*/, PriceOutsideAcceptable /*3*/, MarketNotOpen /*4*/,
    MarketFrozen /*5*/, NoPosition /*6*/, BelowMinSize /*7*/, OiCapExceeded /*8*/, BlockNotionalCapExceeded /*9*/,
    LeverageExceeded /*10*/, UtilisationExceeded /*11*/, InsufficientCollateral /*12*/, Liquidatable /*13*/
}
```

### 9.2 Trader / keeper / liquidator functions (`SablePerps`)

```solidity
function depositCollateral(uint256 amount) external;                         // caller's own account; not when closed
function withdrawCollateral(address to, uint256 amount) external;            // wallet-only; reverts QuantumModeOn if a root is set
function withdrawCollateral(address to, uint256 amount, uint32 leaf, bytes calldata sig) external;
        // quantum mode: WOTS+ signature over views.marginWithdrawDigest(msg.sender, sats, to, amount, leaf)
function requestOrder(uint256 market, bool isLong, uint256 sizeDelta, uint256 collateralDelta,
                      uint256 acceptablePrice, uint256 executionFee, OrderKind kind) external returns (uint256 id);
function cancelOrder(uint256 id) external;                                    // owner only; refunds collateral escrow AND fee
function executeOrder(uint256 id) external;                                   // anyone (keeper); fee to msg.sender
function liquidate(address account, uint256 market) external;                 // anyone; reward to msg.sender
function pokeFunding(uint256 market) external;                                // anyone; reverts MarketFrozen when frozen
// quantum mode (PqGuard, section 4.2 / Appendix Q, margin tags sablehood/v1/margin-{withdraw,rotate,cancel})
function setRoot(bytes32 root) external;
function rotateRoot(bytes32 newRoot, uint32 oldLeaf, bytes calldata oldSig, uint32 newLeaf, bytes calldata newSig) external;
function requestExit(address to) external returns (uint64 nonce);             // 14-day lock, 7-day window
function cancelExit(address account, uint64 nonce, uint32 leaf, bytes calldata sig) external returns (bool wasPending);
function executeExit() external;                                              // needs 0 open positions AND 0 pending orders
```

Order lifecycle:
- `requestOrder` escrows `executionFee` (>= `minExecutionFee`) and, for an increase, `collateralDelta` from free
  collateral. A decrease pays its fee from free collateral too (deposit first if all collateral is in positions).
  Request-time reverts: `AccountClosed`, `ExecutionFeeTooLow(min)`, `EmptyOrder`, `BelowMinSize(min)` (increase with
  0 < size < minSize), `NoOpenPosition` (decrease, or collateral-only increase, without a position), `SideMismatch`,
  `InsufficientFreeCollateral(available, needed)`, `ISableRiskConfig.UnknownMarket`.
- `executeOrder` calls `oracle.updatePrice` then `oracle.executionCheck(market, requestTime)`. While there is no
  round with `requestTime < updatedAt` it reverts `OrderNotYetExecutable(id)` (keepers retry; same-block execution
  or an older round always revert). Otherwise the order is consumed and either executes (`OrderExecuted`) or is
  cancelled (`OrderCancelled(id, keeper, reason)`, increase collateral back to free collateral). Either way the
  keeper gets the fee. Cancel order of checks: `Expired`, `MarketFrozen`, `PriceOutsideAcceptable`, then the risk
  checks (`NoPosition`, `MarketNotOpen` for size increases when not Open, `BelowMinSize`, `OiCapExceeded` (half caps
  when single-source), `BlockNotionalCapExceeded` (per account, market, block), `InsufficientCollateral`,
  `LeverageExceeded`, `Liquidatable`, `UtilisationExceeded`).
- A decrease below `minSize` remaining closes fully; `sizeDelta` above the size is clamped (full close). A full
  close is allowed even when liquidatable and pays `max(0, collateral + pnl - funding - borrow - fee)`. A partial
  decrease must pay everything and leave a healthy position within leverage.
- A collateral-only increase (`sizeDelta = 0`) works in CloseOnly and keeps the old reserve if a bigger one would
  exceed utilisation.

Gating (P9): open / size increase: status `Open`; decrease / close / collateral top-up: not `Frozen`; `liquidate`:
`pd.liquidationsAllowed` else `LiquidationsPaused(market)`; `pokeFunding`: not `Frozen`. Deposits and wallet
withdrawals of free collateral never need a price.

Money flows per settlement: funding (zero-sum ledger `fundingFloat`; pool gets the exact imbalance share, plus all
dust once no position is open) → realised pnl capped at the released reserve (`pool.payProfit` / trader loss to the
pool) → borrow fee to the pool → trading fee incl. skew fee split 60 / 10 / 30 (LP / insurance / `FeeCollector`).
Liquidation: liquidator gets `min(liqFee, remaining equity)`, the rest to the pool; funding the position cannot pay
is covered by `pool.coverBadDebt` (insurance first).

### 9.3 Events (`SablePerps`)

```solidity
event CollateralDeposited(address indexed account, uint256 amount);
event CollateralWithdrawn(address indexed account, address indexed to, uint256 amount, bool withKey, uint32 leaf);
event OrderRequested(uint256 indexed id, address indexed account, uint256 indexed market, OrderKind kind, bool isLong,
                     uint256 sizeDelta, uint256 collateralDelta, uint256 acceptablePrice, uint256 executionFee);
event OrderExecuted(uint256 indexed id, address indexed keeper, uint256 price);
event OrderCancelled(uint256 indexed id, address indexed by, SablePerpsCalc.CancelReason reason);
event PositionOpened(address indexed account, uint256 indexed market, bool isLong, uint256 size, uint256 entry,
                     uint256 collateral, uint256 reserve, uint256 fee);
event PositionIncreased(address indexed account, uint256 indexed market, uint256 sizeDelta, uint256 price,
                        uint256 size, uint256 entry, uint256 collateral, uint256 reserve, uint256 fee);
        // sizeDelta = 0: collateral-only top-up
event PositionDecreased(address indexed account, uint256 indexed market, uint256 sizeDelta, uint256 price, int256 pnl,
                        uint256 fee, uint256 payout, uint256 size, uint256 collateral, uint256 reserve);
        // pnl = realised capped pnl; payout = sats moved to free collateral (the requested collateralDelta)
event PositionClosed(address indexed account, uint256 indexed market, uint256 price, int256 pnl, uint256 fee, uint256 payout);
event PositionSettled(address indexed account, uint256 indexed market, int256 funding, uint256 borrow);
        // funding > 0 paid by the trader, < 0 received; emitted before Opened/Increased/Decreased/Closed/Liquidated
event Liquidated(address indexed account, uint256 indexed market, address indexed liquidator, uint256 price,
                 uint256 size, int256 pnl, uint256 liquidatorReward, uint256 toPool, uint256 badDebt);
event FundingUpdated(uint256 indexed market, int256 rate, int256 fundingIndex, uint256 borrowIndex);
event FundingToPool(uint256 amount);
event FundingShortfall(address indexed account, uint256 indexed market, uint256 shortfall, uint256 covered);
event ExitPayout(address indexed account, address indexed to, uint256 amount, bool ok);
// PqGuard: RootSet, RootRotated, RootRetired, KeyUsed(root, leaf, action 1 withdraw / 2 rotate-old /
//          3 rotate-new / 4 cancel), ExitRequested, ExitCancelled, ExitExecuted (docs/pqguard-integration.md)
```

In one `executeOrder` the order is: oracle / pool events, `FundingUpdated`, `PositionSettled`, the position
event, then `OrderExecuted` or `OrderCancelled`. Indexers should key positions by `(account, market)` and orders
by `id`.

### 9.4 Errors (`SablePerps`)

`ZeroAmount`, `InsufficientFreeCollateral(available, needed)`, `QuantumModeOn`, `ExecutionFeeTooLow(minFee)`,
`EmptyOrder`, `SideMismatch`, `NoOpenPosition`, `BelowMinSize(minSize)`, `UnknownOrder(id)`, `NotOrderOwner`,
`OrderNotYetExecutable(id)`, `NotLiquidatable`, `LiquidationsPaused(market)`, `MarketFrozen(market)`,
`AssetMismatch` (constructor), `OpenPositions(count)`, `PendingOrders(count)`; from PqGuard: `ZeroRoot`,
`RootAlreadySet`, `RootUnavailable(root)`, `NoRoot`, `AccountClosed`, `LeafOutOfRange(leaf)`,
`KeyAlreadyUsed(root, leaf)`, `BadSignature`, `ZeroAddress`, `NoPendingExit`, `ExitLocked(unlockAt)`,
`ExitExpired(expiresAt)`; OpenZeppelin `ReentrancyGuardReentrantCall`.

### 9.5 Public state (`SablePerps`)

```solidity
IERC20 sats; ISablePool pool; ISableOracle oracle; ISableRiskConfig riskConfig; SablePerpsCalc calc;
address feeCollector; IWotsVerifier verifier; uint256 minExecutionFee;
bytes32 MARGIN_WITHDRAW_TAG, MARGIN_ROTATE_TAG, MARGIN_CANCEL_TAG;   // keccak256("sablehood/v1/margin-...")
mapping(address => uint256) freeCollateral, openPositionCount, pendingOrderCount;
mapping(address => mapping(uint256 => Position)) positions;        // tuple getter; prefer views.getPosition
mapping(uint256 => Order) orders;                                   // tuple getter; prefer views.getOrder
mapping(uint256 => MarketState) markets;                            // tuple getter; prefer views.getMarketState
uint256 nextOrderId, totalOpenPositions, fundingSentToPool;  int256 fundingFloat, poolFundingE36;
function marketAggregates() external view returns (IPerpsAggregates.MarketAggregate[] memory);   // used by pool NAV
// PqGuard: rootOf, rootOwner, rootRetired, closed, pendingExit, exitNonce, isUsed, usedBitmap, usedCount, exitState
```

### 9.6 Views (`SablePerpsViews`)

```solidity
function marginWithdrawDigest(address account, address token, address to, uint256 amount, uint32 leaf) external view returns (bytes32);
function marginRotateDigest(address account, bytes32 oldRoot, bytes32 newRoot) external view returns (bytes32);
function marginCancelDigest(address account, uint64 nonce) external view returns (bytes32);
        // section 4.4 encoding with contract = address(perps) and the account's current root
function getPosition(address account, uint256 market) external view returns (SablePerpsCalc.Position memory);
function getOrder(uint256 id) external view returns (SablePerps.Order memory);           // account == 0: gone
function getMarketState(uint256 market) external view returns (SablePerps.MarketState memory);
function openInterest(uint256 market) external view returns (uint256 longOI, uint256 shortOI, int256 skew);
function marketView(uint256 market) external view returns (SablePerpsCalc.MarketIn memory projected, int256 fundingRate);
        // indices projected to now at oracle.getPrice (exactly what the next accrual writes)
function positionHealth(address account, uint256 market) external view returns (
        PerpsMath.PositionHealth memory h, int256 fundingDue, uint256 borrowDue, uint256 liquidationPrice, uint256 price);
        // reverts NoOpenPosition; h = {pnl, notional, closeFee, equity, maintenance, liquidatable}
function isLiquidatable(address account, uint256 market) external view returns (bool);
function marketAggregates() external view returns (IPerpsAggregates.MarketAggregate[] memory);
```

Keeper loop: watch `OrderRequested`; after a new oracle round (`oracle.getPrice(m).updatedAt > requestTime`) call
`executeOrder(id)`; a revert `OrderNotYetExecutable` means "wait for the next round". Liquidator loop: for open
positions, `views.isLiquidatable(account, market)` then `liquidate`. Call `pokeFunding(m)` for idle markets at
least hourly.
