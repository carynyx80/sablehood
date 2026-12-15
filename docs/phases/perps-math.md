# Phase: Stage 3 perps math + perps building blocks (no PqGuard)

Branch `wave1/perps-math`. Builds everything `SablePerps` sits on; `SablePerps` itself (margin accounts,
orders, liquidations, PqGuard) is a later phase — see `docs/perps-integration.md` for its exact API.

## Built

| Area | Path |
|---|---|
| Normative math spec (units, scales, per-formula rounding) | `packages/perps-ref/SPEC.md` |
| Python Decimal reference (80 digits) + independent integer cross-check | `packages/perps-ref/perps_ref/math.py` |
| KAT generator (seed `sablehood/v1/perps-kat`, 506 cases) | `packages/perps-ref/gen_kat.py` → `kat/perps.json` |
| TS bigint port `@sablehood/perps-math` | `packages/perps-math/` |
| Solidity library (OZ `mulDiv`, explicit rounding) | `packages/contracts/src/perps/PerpsMath.sol` |
| Bounded risk parameters + market registry | `packages/contracts/src/perps/SableRiskConfig.sol` |
| Oracle adapter (staleness, divergence, market hours, gap band, breaker, sequencer, corporate action) | `packages/contracts/src/perps/SableOracle.sol` |
| LP pool (sLP shares, cooldown queue, reserves, insurance, bad debt) | `packages/contracts/src/perps/SablePool.sol` |
| Protocol fee holder | `packages/contracts/src/perps/FeeCollector.sol` |
| Interfaces for SablePerps | `packages/contracts/src/perps/interfaces/` |
| Gas notes | `docs/measurements/perps.json` (written by `test/perps/PerpsGas.t.sol` with `WRITE_MEASUREMENTS=1`) |

KAT coverage (506 cases, 28 functions): linear/inverse pnl incl. tiny (1) and huge (2^96−1) size, entry = exit,
×100 / ÷100, ±1 wei; notional; trade fee; skew fee (increase both sides, reduce both sides, flips, never
negative, cap beyond scale); fee split; funding rate clamp; funding index over 1 s / 1 h / 30 days both signs;
funding owed rounding; borrow rate/index/owed; equity; maintenance; liquidatable at maintenance −1/0/+1;
position health at max leverage and at the maintenance boundary ±1 sat; liquidation split incl. bad debt;
liquidation price (max leverage, 1×, 2×, over-collateralised, negative/zero net collateral, tiny/huge size) and
health at liqPrice −1/0/+1 wei and ±10 bps; reserve, profit cap, leverage and utilisation limits; entry
accumulators and side pnl for NAV.

## Tests (all green on this branch)

```
packages/perps-ref/.venv/bin/python -m pytest -q packages/perps-ref        # 9 passed
pnpm --filter @sablehood/perps-math build && pnpm --filter @sablehood/perps-math test   # 510 passed
cd packages/contracts && forge test --offline --match-path 'test/perps/*'  # 75 passed (6 suites)
```

The Foundry KAT test (`PerpsMathKat.t.sol`) replays every case of `kat/perps.json` and compares strings of the
exact integers; corrupting one expected value makes it fail (checked manually).

## Deferred / not in this phase

- `SablePerps` (orders, positions, liquidation, PqGuard margin quantum mode), handler-based invariant suites
  P1–P9 across the full system, fork tests on 4663: next phase.
- Average-entry update on position increase is specified in `docs/perps-integration.md` 6.2 but not KAT-locked.
- No real feed addresses: V6, V13, V14 (uiMultiplier semantics), V15 (market-hours behaviour), V16 (sequencer
  feed), V17 (second source) are unverified. Deploy scripts must take them as inputs once logged.
- Sequencer fallback when no uptime feed exists (V16 "gap in block timestamps") is not implemented; the oracle
  then runs without a sequencer check (`sequencerFeed = address(0)`), which must be decided at deploy time.
- Gas numbers are local EVM execution gas with mock feeds; Arbitrum L1 data cost (V25) and keeper economics (V26)
  need testnet measurements.
