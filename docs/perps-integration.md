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
perps      = new SablePerps(sats, pool, oracle, riskConfig, feeCollector, verifier, ...)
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
package `@sablehold/perps-math` returns identical integers for the UI.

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
