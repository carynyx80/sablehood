# Phase: web trade, pool and stake (`wave3/web-trade`)

Date: 2026-12-14. Branch `wave3/web-trade` (from `claude/nifty-cannon-bps2pn` at 3d06f57).

This phase connects `/trade`, `/pool`, `/stake` and the perps parts of `/portfolio` in `apps/web` to the
stage-3 perps contracts (SablePerps, SablePerpsViews, SableOracle, SableRiskConfig, SablePool) and to
SableStaking.

- Every chain read goes through `dualRead` (`src/lib/dualRead.ts`). A snapshot is read from both RPCs at one
  block number.
- Every write button is disabled unless both the market/pool read and the account read come back `agree`.
- The UI computes no number of its own. Values are contract reads, or formulas from `@sablehood/perps-math`
  (KAT-locked to the contracts) applied to contract reads.
- All UI text lives in `packages/config/src/copy-perps.ts`.

## What was built

| Path | What |
|---|---|
| `src/lib/perps/addresses.ts` | Contract addresses from the bundled deployment, plus the log `fromBlock`. |
| `src/lib/perps/reads.ts` | `readTrade`, `readMarket`, `readAccount`, `readPool`, `readPoolAccount`. Each snapshot is read at one block. Orders, pool requests and pool history come from contract events. |
| `src/lib/perps/status.ts` | Oracle status (open / close-only / frozen), the 13 reason bits, and the 14 cancel reasons. |
| `src/lib/perps/policy.ts` | `configuredMarkets` and `marketBlock`. A market is tradable only if all of these hold: it has a config entry, the entry is `enabled`, its kind matches, its feeds are verified, and those feeds are exactly the feeds the oracle reads on chain. Closing is never blocked by policy. |
| `src/lib/perps/ticket.ts` | Ticket math: leverage → size using the exact perps-math fee, and the open preview (fee, collateral after fee, liquidation price, max-payout reserve). The preview runs the contract's checks: min size, OI cap (halved when the market is single-source), per-block notional cap, leverage, liquidatable at open, utilisation. It also computes the acceptable price and the liquidation distance. |
| `src/lib/perps/format.ts` | Price, size, funding (per hour) and ratio formatting. Shows the "never liquidatable" sentinels. |
| `src/lib/perps/hooks.ts` | `useDualRead` (react-query, 6 s refresh), `canSign`, and `useTx`. `useTx` checks the chain id, writes, waits for the receipt, toasts the result and invalidates the reads. |
| `src/lib/perps/keys.ts`, `wots.worker.ts` | Margin one-time keys: the used-leaf bitmap, the on-chain and local `marginWithdrawDigest`, and the worker that builds the key tree. |
| `src/features/trade/*` | Market list with status pills; market panel (price, last round, funding, OI vs caps, per-block cap, block reason); order ticket; positions (health, PnL, funding/borrow due, liquidation price from `SablePerpsViews.positionHealth`, partial/full close, collateral orders); pending orders with cancel and cancel reasons; margin panel; keyed withdraw; portfolio cards. |
| `src/features/pool/PoolWorkspace.tsx` | NAV, NAV per share, assets, reserved, utilisation, insurance and unrealised trader PnL. Deposit, request withdrawal, claim/cancel, inflow/payout history. |
| `src/features/stake/*` | Stake / request unstake / withdraw / claim on SableStaking. The page needs `NEXT_PUBLIC_TOKEN_ADDRESS` and shows a refusal if `stakeToken()` differs from it. Shows the distribution history (`RewardAdded`) and buybacks when a buyback contract is deployed. |
| `packages/config/src/copy-perps.ts` | All copy for these screens. |
| `packages/config/src/risk.ts` | `perps.acceptablePriceToleranceBps` (default 50, bounds 1–500). This is a UI default for the ticket, not a contract parameter. |
| `apps/web/scripts/bundle-deployments.mjs` | Adds the `DEPLOYMENTS_DIR` and `MARKET_OVERRIDES_FILE` env vars, used only for local e2e builds. Refuses an override for mainnet 4663. `src/generated/market-overrides.ts` is empty by default. |
| `apps/web/e2e-perps/` | Playwright suite against a local anvil stack (see below). |
| `apps/web/test/perps.test.ts` | Vitest units. |

### Honest states
- **Markets in the shared config.** `packages/config/src/markets.ts` has `enabled: false` and null feeds until V13 and later items are verified. With that config, every on-chain market shows "Opening off" and the ticket stays disabled. Closing still works.
- **Oracle states.** Stale, frozen, close-only, market-hours closed, sequencer down/grace, divergence, gap and circuit breaker are shown from `getPrice().status/reasons`. They are never inferred locally.
- **Quantum mode.** When a margin account has a root, the wallet-only withdraw button is removed, because the contract refuses it. Withdrawals then go through the WOTS+ path. The digest is read from `SablePerpsViews` and must match the locally computed digest, from both RPCs, before a leaf signs.
- **No E2E wallet in the bundle.** The e2e suite injects an EIP-1193 provider into the page from Playwright, and anvil impersonates the accounts. No private key exists anywhere, and nothing e2e-specific is compiled into `src`.

## E2E harness (`pnpm --filter @sablehood/web e2e:perps`)

`e2e-perps/global-setup.ts` starts the stack (`e2e-perps/stack.ts`):
1. anvil on chain 31337.
2. `DeployLocalStack`, `DeployStage1`.
3. Mock feeds (test-only contracts from `packages/contracts/test`), deployed to the local chain only.
4. `DeployStage3` with two markets:
   - BTC-USD (inverse).
   - TSLA-BTC (linear, single source, a closed session). This market is disabled in the override list, so it shows the config-disabled state.
5. sbSATS minted through the real bridge flow: headers, attestation, deposit proof.
6. SableToken + SableStaking.
7. `anvil_setChainId(46630)` so the app runs against the configured testnet id. `anvil_autoImpersonateAccount(true)` is needed after this, because anvil's unlocked signers keep chain id 31337 and would otherwise refuse the transaction.

The web app is then built with `NEXT_DIST_DIR=.next-perps`, stage 3, and both RPC env vars pointing at the node (`127.0.0.1` and `localhost`, so there are two sources). It is served with `next start`.

`E2E_PERPS_SKIP_BUILD=1` reuses the build. This is safe because addresses are deterministic on a fresh anvil.

Specs run serially and in file order, because they share one chain:
- `1-trade`:
  - Markets come from chain, with frozen and market-hours states.
  - Margin deposit, then a long through request → keeper execute. The liquidation price must equal `positionHealth`.
  - An order is cancelled outside the acceptable price, and an owner cancel works.
  - After a stale heartbeat the market is close-only and the close executes.
- `2-keyed`: `setRoot`, the wallet-only path is gone, the phrase rebuilds the tree in the worker, the keyed withdraw spends one leaf (`usedCount == 1`).
- `3-pool`: deposit, request withdrawal, 48 h cooldown, claim. Stats are compared with contract reads.
- `4-stake`: stake, distribution plus claim, request unstake, 7-day cooldown, withdraw.
- `layout` (Pixel 7): no horizontal scroll on `/trade`, `/pool`, `/stake`, `/portfolio`.

## Commands and results

See the report on the branch commit; summary:

```
pnpm --filter @sablehood/web typecheck          -> ok
pnpm --filter @sablehood/web test               -> all files pass (incl. test/perps.test.ts)
pnpm --filter @sablehood/web check:src          -> clean
node scripts/check-repo.mjs                     -> OK
pnpm --filter @sablehood/web build              -> ok (stage 1 default env)
pnpm --filter @sablehood/web e2e:perps          -> 11 passed (desktop-chromium 7, pixel-7 4)
```

## Open points

- **No price chart.** It needs the indexer API for recorded oracle rounds. The panel says so.
- **Not in the UI:** margin `setRoot`, rotate and the 14-day exit. The keyed withdraw assumes the root was set elsewhere (the e2e sets it from Node).
- **Not built:**
  - A "signed, not confirmed" tray for broadcast keyed withdrawals. The leaf is recorded in IndexedDB before broadcast, so it is never reused.
  - Increasing an existing position from the ticket. The ticket opens new positions only; positions support collateral orders and partial or full close.
- **`MAX_EPOCH` is 31.** Phrase matching tries key epochs 0–31.
- **Logs are read from block 0** when a deployment file has no block numbers. `DeployStage3` writes none, so on a long chain this should be bounded by deploy blocks or an indexer.
- **The mobile order ticket** is a stacked card, not a bottom sheet.
- **The market override file** is only for local e2e builds. Production uses `packages/config/src/markets.ts`, whose markets stay disabled until their feeds are verified.
