# Phase: Stage 3 SablePerps contract (`wave2/perps`)

Date: 2026-12-14. Branch `wave2/perps` (from fd355ac). Builds the perps contract on top of the stage 3 building
blocks of `docs/phases/perps-math.md` (PerpsMath, SableRiskConfig, SableOracle, SablePool, FeeCollector). The
final public API for keepers, indexer and web is `docs/perps-integration.md` section 9.

## Built

| Path | What |
|---|---|
| `packages/contracts/src/perps/SablePerps.sol` | Margin accounts (sats only), PqGuard quantum mode with the MARGIN_* tags, two-step market orders, isolated positions (one per account and market), liquidations, funding / borrow accrual, fee split, custody. Implements `IPerpsAggregates` for pool NAV. |
| `packages/contracts/src/perps/SablePerpsCalc.sol` | Stateless settlement and risk computation (all formulas through `PerpsMath`): index deltas, increase / decrease / liquidation / health. Called with STATICCALL. |
| `packages/contracts/src/perps/SablePerpsViews.sol` | Read-only helpers: margin digests (section 4.4), struct getters, projected funding, position health / liquidation price. |
| `packages/contracts/src/perps/SablePerpsEntry.sol` | Internal library: average entry on increase (linear weighted mean; inverse harmonic mean; rounded against the trader). |
| `packages/contracts/script/DeployStage3.s.sol` | Env-driven stage 3 deployment (feeds, addresses and every risk parameter are inputs); refuses markets with zero or code-less feeds; lists markets only when the broadcaster is the governor, otherwise records the governor calls. |
| `packages/contracts/test/perps/SablePerps*.sol`, `DeployStage3.t.sol` | Unit, quantum-mode (real WOTS+ via ffi), KAT end-to-end, adversarial, reentrancy, invariant (P1-P9), gas and deploy-script tests. |
| `docs/measurements/perps-contract.json` | Local execution gas (written only with `WRITE_MEASUREMENTS=1`). |

No existing contract was changed: no bug was found in SableOracle, SablePool, SableRiskConfig, FeeCollector,
PerpsMath or PqGuard that needed a fix.

### Why three contracts

`SablePerps` with all logic inlined compiled to 34.7 KB (solc 0.8.26, optimizer 10,000 runs, no via-IR). The pure
computation moved to `SablePerpsCalc` (a separate contract, not an external library, because external library
calls are DELEGATECALLs, which the opcode policy forbids) and the views / digests to `SablePerpsViews`. All state
and every token transfer stay in `SablePerps`. Calc and Views hold no funds and have no admin.

| Contract | Runtime size | Margin to EIP-170 |
|---|---|---|
| SablePerps | 24,096 B | 480 B |
| SablePerpsCalc | 12,771 B | 11,805 B |
| SablePerpsViews | 7,004 B | 17,572 B |

## Behaviour (summary; exact API in docs/perps-integration.md section 9)

- Collateral: `depositCollateral`; free collateral leaves by `withdrawCollateral(to, amount)` (wallet only, refused
  once a root is set) or `withdrawCollateral(to, amount, leaf, sig)` (WOTS+ over `marginWithdrawDigest`), or by the
  14-day exit (`requestExit` / `cancelExit` / `executeExit`), which needs no open positions and no pending orders
  and closes the account permanently (no deposit, order or new root afterwards). A failed exit transfer keeps the
  balance in the closed account, withdrawable by its wallet (the root is gone), as in SableVault.
- Orders: `requestOrder` escrows fee (+ collateral for an increase); `executeOrder` needs an oracle round with
  `requestTime < updatedAt <= requestTime + maxExecutionDelay` (else reverts `OrderNotYetExecutable`, or cancels
  as `Expired`); a price outside `acceptablePrice`, a frozen market or any failed risk check cancels with a reason,
  returns the collateral and pays the keeper. `cancelOrder` (owner) refunds collateral and fee.
- Risk checks on increase: min size, OI caps per side (halved when single-source), per-account per-block notional
  cap, leverage, health after the increase, utilisation (profit reserve `maxProfitMultiple x collateral` taken with
  `pool.reserve`). Close-only blocks size increases only; frozen blocks every execution, liquidation and poke.
- Settlement order: funding (zero-sum float; pool gets the exact imbalance share and, once no position is open, all
  dust), realised pnl capped at the released reserve, borrow fee, trading + skew fee split 60 / 10 / 30.
- Liquidation by anyone iff `PerpsMath.positionHealth(...).liquidatable` and `liquidationsAllowed`; liquidator gets
  `min(liqFee, equity)`, the rest goes to the pool; funding the position cannot pay goes to `pool.coverBadDebt`.
- ReentrancyGuard on every external state-changing function; custom errors; events for every state change.

### Design choices to note

- Average entry on increase is not part of the KAT-locked PerpsMath set (see shortfalls). Implemented in
  `SablePerpsEntry` exactly as `docs/perps-integration.md` 6.2 suggests: linear `(s0*e0 + d*p)/(s0+d)`, inverse
  harmonic mean `(s0+d)*e0*p/(s0*p + d*e0)` (keeps the inverse pnl additive), Ceil for longs and Floor for shorts.
- Digest views live on `SablePerpsViews` (`marginWithdrawDigest`, `marginRotateDigest`, `marginCancelDigest`) with
  `contract = address(perps)`; signers must use the perps address, not the views address.
- `minExecutionFee` is a constructor input (sats); nothing is hard-coded.
- A decrease order's execution fee comes from free collateral (deposit first when everything is in positions).
- A full close is allowed even when the position is liquidatable (the owner pays the close fee instead of the
  liquidation fee); a partial decrease must leave a healthy position.
- A collateral-only top-up keeps the old reserve if a larger one would exceed utilisation (a margin top-up is never
  refused for pool reasons).

## Tests and results (all run 2026-12-14, forge 1.5.1, solc 0.8.26)

```
export PATH=/root/.foundry/bin:$PATH; cd packages/contracts
pnpm install && pnpm --filter @sablehood/wots build                       # ffi signer

forge test --offline                         -> 48 suites, 497 passed, 0 failed, 9 skipped (ffi suites skip)
FOUNDRY_PROFILE=ffi forge test --offline     -> 48 suites, 560 passed, 0 failed, 0 skipped
FOUNDRY_PROFILE=ci forge test --offline --match-contract '^SablePerpsInvariantTest$'
                                             -> 8 invariants passed, 512 runs x depth 128 (65,536 calls each)
FOUNDRY_PROFILE=ffi forge coverage --offline --match-path 'test/perps/*' --report summary --no-match-coverage 'test/|script/'
forge build --offline --ast && node ../../scripts/check-opcodes.mjs    -> 28 deployed contracts clean
node ../../scripts/check-repo.mjs                                      -> OK
WRITE_MEASUREMENTS=1 FOUNDRY_PROFILE=ffi forge test --offline --match-contract SablePerpsGasTest   -> writes the gas file
```

New suites (test/perps):

| Suite | Tests | What |
|---|---|---|
| `SablePerps.t.sol` (SablePerpsTest) | 62 | Every function, error, event and cancel reason; constructor checks; fee split; average entry; caps; utilisation; funding zero-sum and flush; views; calc quotes equal execution. |
| `SablePerpsQuantum.t.sol` | 7 (ffi) | Appendix-Q-style margin quantum mode with real WOTS+ signatures: keyed withdraw (replay, binding of to / amount / leaf, other tree, other account), wallet-only withdraw blocked, position collateral not withdrawable, rotate (both trees, pending exit cancelled, old tree dead, retired root unregistrable), exit lifecycle with open positions blocking, closed account cannot reopen / deposit / trade, third-party cancelExit incl. stale nonce, signature bound to the contract. |
| `SablePerpsKat.t.sol` | 4 | KAT end-to-end through deposit -> requestOrder -> executeOrder: 61 positionHealth cases (pnl, notional, close fee, equity, maintenance, liquidatable; 41 of them liquidated through `liquidate`, the others refused), 18 liquidationPrice, 56 linear/inverse pnl realised on close, 13 tradeFee charged on open; all exact. |
| `SablePerpsAdversarial.t.sol` | 10 + 6 | Zero / negative / huge answers, `answeredInRound < roundId`, older round, same block, stale -> expired / frozen, diverging secondary, sequencer down + grace, market-hours transition, LP sandwich around a trader loss (gains nothing: NAV marks unrealised pnl), dust-order griefing; reentrancy via a hooked test-only collateral token into withdraw / deposit / execute (keeper fee) / liquidate (reward) / exit payout / requestOrder. |
| `SablePerpsInvariant.t.sol` | 8 invariants + 1 | Handler with traders, keeper, liquidator, LPs, stranger, governor and adversarial prices (moves, breaker gaps, stale periods, divergence, market hours, sequencer downtime). P1 solvency and exact custody, P2, P3 (+ aggregates == positions), P4, P5 (funding ledger reconciled from events, flushed at zero positions), P6, P7, P8 (pool ledger reconciled from events), P9. A deterministic path test proves the handler reaches opens, closes, cancels and liquidations. |
| `SablePerpsGas.t.sol` | 1 | Gas guards; writes `docs/measurements/perps-contract.json` only with `WRITE_MEASUREMENTS=1`. |
| `DeployStage3.t.sol` | 5 | Wiring, governor-broadcaster lists markets, other governor gets validated calls, refusal of zero / code-less feeds and inputs, env parsing. |

### Coverage (`forge coverage`, perps tests incl. ffi)

| File | Lines | Statements | Branches | Functions |
|---|---|---|---|---|
| SablePerps.sol | 100.00% (241/241) | 99.69% (319/320) | 98.67% (74/75) | 100.00% (28/28) |
| SablePerpsCalc.sol | 98.77% (161/163) | 98.91% (181/183) | 92.00% (23/25) | 100.00% (15/15) |
| SablePerpsViews.sol | 100.00% (55/55) | 98.31% (58/59) | 75.00% (3/4) | 100.00% (13/13) |
| SablePerpsEntry.sol | 100.00% (6/6) | 100.00% (14/14) | 100.00% (3/3) | 100.00% (1/1) |

### Gas (local execution gas, `docs/measurements/perps-contract.json`)

Cold storage (`vm.cool` on every touched contract) to approximate a fresh transaction; excludes intrinsic,
calldata and Arbitrum L1 data gas (V25/V26 need testnet).

| Call | Gas |
|---|---|
| executeOrder, open (inverse, BTC-USD) | 633,769 |
| executeOrder, open (linear with uiMultiplier) | 659,729 |
| executeOrder, increase (inverse) | 344,550 |
| executeOrder, partial decrease in profit | 331,850 |
| executeOrder, full close in profit | 323,563 |
| executeOrder, cancel (price outside acceptable) | 181,520 |
| liquidate (inverse) | 264,797 |
| withdrawCollateral with WOTS+ | 138,374 |
| withdrawCollateral wallet-only | 20,796 |
| requestOrder | 212,205 |
| depositCollateral | 44,733 |

## Shortfalls / open points

- The average-entry formula is not KAT-locked: `packages/perps-ref/SPEC.md`, the Python reference and the TS port
  were outside this phase's paths. It should be added to SPEC + `kat/perps.json` and checked against
  `SablePerpsEntry` (rounding: Ceil long / Floor short).
- Branch coverage of the helper contracts is below 95% (SablePerpsCalc 92%, SablePerpsViews 75%); SablePerps
  itself is at 98.67%.
- The KAT end-to-end test covers the 148 cases of positionHealth / liquidationPrice / pnl / tradeFee that the risk
  config bounds admit (fee <= 100 bps, mmr >= 50 bps, leverage <= 50x, sizes < 2^95 for single-source caps, not
  liquidatable at entry). The other cases stay covered by `PerpsMathKat.t.sol` at library level.
- P1 is asserted in the strict form (`max(totalAssets, reserved)`), never violated in 512 x 128 runs. A long run of
  maximal funding shortfalls paid from LP assets could in principle bring `totalAssets` below `reserved` (profits
  then wait for inflows); the pool's `coverBadDebt` design, not SablePerps, decides that.
- Gas numbers are local EVM execution only; fork / testnet measurements are separate items.
- `test/perps/PerpsGas.t.sol` now also writes `docs/measurements/perps.json` only with `WRITE_MEASUREMENTS=1`
  (wave 3; it used to rewrite the file on every run), like the SablePerps gas test.
