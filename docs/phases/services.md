# Phase: backend services (Railway) and custody CLI

Branch `wave2/services`. This phase adds the ABI package, six Railway services, the offline custody CLI,
a local deploy script and the tests below. Nothing here is deployed, and no contract is deployed on
Robinhood Chain yet. Every service boots without contracts and reports `not-deployed`. None of them
invents data.

## What is built

| Path | What it does |
|---|---|
| `packages/abi` | `scripts/gen.mjs` turns `packages/contracts/out/**` (contracts under `src/`) into `as const` ABIs in `src/generated/` (committed; `--check` mode for CI). Every service uses these generated ABIs only (the provisional `src/pending/` ABIs were removed in wave 3); `test/abi.test.ts` pins the SablePerps section 9 selectors, the PqGuard events shared by SableVault and SablePerps, and the `provePayout`/`proveRefund` signatures. `deployments.ts` / `node.ts` load `deployments/<chainId>.json` (Q7.6 shape) or `DEPLOYMENTS_JSON` (inline JSON or a path). The loader returns `null` when the file is absent. |
| `apps/indexer` | Event-sourced indexer: viem `getLogs` for every deployed contract → `chain_events` → projections (Drizzle, Postgres). 64-block provisional window, reorg detection and rollback with replay of the affected keys only, idempotent handlers, `reindex`. Owns the schema and migrations (`apps/indexer/drizzle`). Exports `./schema`, `./db`, `./kit` (env, logging, health server, RPC, heartbeat) for the other services. |
| `apps/relayer` | One hot EOA: batches Bitcoin headers into `BtcHeaderRelay`, `proveDeposit` after `minConf`, `provePayout`, `mintQueued` (one per round), and `cancelExit` relays (vault and margin). Shared `TxSender` (exported as `./tx`): simulate first, global and per-account rate limits, fee cap, minimum balance, nonce manager, same-nonce fee bumps that never exceed the cap. |
| `apps/btc-watcher` | Two Bitcoin sources (Bitcoin Core JSON-RPC + an Esplora-compatible API). Tracks headers, payments to registered scripts (mempool → confirmations), custodian payouts and source health. Any disagreement → `btc_source_status.compare = false`, an alert on `/status`, and no proof data. Optional operator key: `registerScript` with addresses derived from `CUSTODY_XPUBS`. Exports `./sources`. |
| `apps/reserves` | Every `RESERVES_INTERVAL_SEC` (default 600 = `risk.bridge.reservesIntervalSec`): confirmed UTXOs of all reserve scripts from both sources. If the sources agree, it stores the list and calls `attest(btcHeight, blockHash, totalSats, utxoSetRoot)`. The root is defined in `docs/reserves-root.md` and implemented once in `apps/reserves/src/root.ts` (exported as `@sablehood/reserves/root`; browser-safe). |
| `apps/keepers` | Order execution gated on `SableOracle.executionCheck` (Ok → execute, NotYetFresh → wait, Expired → `executeOrder` settles the cancellation), with backoff. Liquidation scanner: a `perps-math` liquidation-price band as prefilter, then simulation of `liquidate`, which is the on-chain check. `pokeFunding` per market once `markets(m).lastAccrual` is older than `KEEPER_FUNDING_INTERVAL_SEC` (trades accrue too), skipped while the oracle reports Frozen (the call reverts `MarketFrozen`). An order's `requestTime` is the timestamp of its `OrderRequested` block (`requestOrder` stores `block.timestamp`; the event does not carry it). Positions are tracked from `PositionOpened/Increased/Decreased/Closed` and `Liquidated`; one first seen through Increased/Decreased is re-read with `positions(account, market)`. Market-hours/breaker transitions (`getPrice` status ≠ stored `lastStatus` → `updatePrice`). All SablePerps ABI use is confined to `src/perps-adapter.ts`. |
| `apps/api` | Fastify + zod + `@fastify/rate-limit` + `@fastify/cors` (origin = `CORS_ORIGIN`). It serves every route of 11.4 and logs route patterns only, never URLs or addresses. |
| `custody/` | OFFLINE CLI (never deployed, holds no keys): `fetch` (read-only RPC → `pending.json`), `build` (unsigned payout PSBT + plan), `check` (what every signer runs on the PSBT they are asked to sign). |
| `packages/contracts/script/DeployLocalStack.s.sol` | Local only (`block.chainid == 31337`). Deploys relay (signet mode, synthetic regtest-difficulty headers mined in the script), registry, ledger, sats and bridge with the fixture wiring, then extends the relay by `LOCAL_BTC_BLOCKS` (default 12). |

Every service has `src/`, `package.json` (`build`, `start`, `test`, `typecheck`), `.env.example` (names
only), `Dockerfile` (+ `Dockerfile.dockerignore`) and `railway.json`. Each validates its env with zod at
boot and exits with one line per problem (`NAME: is required but not set`). It never echoes a value.
Logs are JSON lines. Keys that may carry personal data (account, address, owner, ip, script, xpub,
signature, body, …) are scrubbed.

## Per service

All services expose `GET /healthz` (liveness) and serve on `PORT` (default 8080). The worker services
also expose `GET /status` (a JSON report). They write the same report to `service_heartbeats` every
~30 s when they have a database, and `GET /v1/status` on the api shows it.

### api

- **Required to boot:** `CHAIN_ID`, `CORS_ORIGIN` (comma-separated origins, no path).
- **Optional:** `RATE_LIMIT_PER_MIN` (120), `DATABASE_URL`, `RPC_ARCHIVE_URL`, `RPC_FALLBACK_URL`, `DEPLOYMENTS_JSON`, `BITCOIN_RPC_URL`, `BITCOIN_RPC_USER`, `BITCOIN_RPC_PASSWORD`, `BTC_SECOND_SOURCE_URL`, `BTC_API_BASE`, `BTC_NETWORK` (mainnet), `RELAYER_URL`, `PORT`, `LOG_LEVEL`.
- **Which variable enables what:**

| Route | Needs | Without it |
|---|---|---|
| `GET /healthz` | – | always 200 |
| `GET /v1/status` | – (each probe uses what is configured) | probes report `not-configured`; `contracts: "not-deployed"` without deployments; `bridge: null` |
| `GET /v1/accounts/:address` | deployments + `DATABASE_URL` | `503 {"error":"not-deployed"}` / `503 {"error":"db-unavailable"}` |
| `GET /v1/bridge/deposits/:address` | deployments + DB | same |
| `GET /v1/bridge/withdrawals/:address` | deployments + DB | same |
| `GET /v1/reserves` | deployments + DB | same; with data it returns the UTXO list, the attestation and the root recomputed server-side |
| `GET /v1/markets`, `GET /v1/markets/:id/rounds?from&to` | deployments + DB | same; rounds default to the last 24 h, max 5000 |
| `GET /v1/positions/:address` | deployments + DB | same |
| `GET /v1/pool` | deployments + DB | same (realised totals by kind from events, recent flows, LP withdrawal queue) |
| `GET /v1/spot/quote?tokenIn&tokenOut&amountIn` | a **verified** QuoterV2 in `apps/api/src/config/spot.ts` (V19) + RPC | `501 {"error":"not-configured"}`; the table is empty because V19 is unverified. Once configured, it quotes every direct/2-hop route at one pinned block and returns all routes plus the best one. |
| `GET /v1/scan/btc/:address` | `BTC_API_BASE` (Esplora-compatible) | `503 {"error":"not-configured"}`; validates the address for `BTC_NETWORK`; 60 s cache |
| `POST /v1/relay/cancel` | deployments + `RELAYER_URL` | `503 not-deployed` / `503 not-configured`; forwards to the relayer's `POST /relay/cancel`, which does the full validation; at most 10 requests/min per client |

`/v1/status` reports real checks: block number and latency for each configured RPC, the hostname
only (never the URL with its key), tips of both Bitcoin sources and whether they agree, a DB round
trip, service heartbeats, the hot-wallet balances of the signers named in the heartbeats, and bridge
health read from the contracts: `reserveHealthy`, `anyOverdue`, the overdue count (pending
withdrawals older than `params().payoutSlaSec`), `paused` and `mintHeadroom`. Results are cached for 5 s.

- **Run:** `pnpm --filter "@sablehood/api..." run --if-present build && CHAIN_ID=4663 CORS_ORIGIN=http://localhost:3000 node apps/api/dist/main.js`

### indexer

- **Required:** `DATABASE_URL`, `CHAIN_ID`, `RPC_ARCHIVE_URL`.
- **Optional:** `RPC_FALLBACK_URL`, `START_BLOCK` (default: first deploy block), `DEPLOYMENTS_JSON`, `INDEXER_BATCH_SIZE` (2000), `PORT`, `MIGRATIONS_DIR`, `LOG_LEVEL`.
- **Commands:** `node apps/indexer/dist/main.js [run|migrate|reindex]`. `run` also applies migrations. With no deployments it stays idle and reports `not-deployed`.
- **Routes:** `/healthz`, `/status`.

### relayer

- **Required:** `CHAIN_ID`, `RPC_ARCHIVE_URL`, `RELAYER_PRIVATE_KEY`, `RELAY_MAX_FEE_GWEI`, `RELAY_MIN_BALANCE_WEI`.
- **Optional:** `RPC_FALLBACK_URL`, `DATABASE_URL` (needed for the header/proof jobs, which read the watcher's tables), `DEPLOYMENTS_JSON`, `RELAY_RATE_PER_MIN` (30), `RELAY_CANCEL_PER_ACCOUNT_PER_HOUR` (6), `RELAY_HEADER_BATCH` (20), `RELAY_POLL_MS` (15000), `PORT`.
- **Routes:** `/healthz`, `/status`, `POST /relay/cancel` (internal; reached through the api).

### btc-watcher

- **Required:** `BITCOIN_RPC_URL`, `BTC_SECOND_SOURCE_URL`, `DATABASE_URL`, `CHAIN_ID`, `RPC_ARCHIVE_URL`.
- **Optional:** `BITCOIN_RPC_USER`, `BITCOIN_RPC_PASSWORD`, `BTC_NETWORK` (mainnet; checked against Core's chain at boot), `RPC_FALLBACK_URL`, `DEPLOYMENTS_JSON`, `OPERATOR_PRIVATE_KEY` + `CUSTODY_XPUBS` (three **public** xpubs, comma-separated; an xprv is refused) to register scripts, `OPERATOR_MAX_FEE_GWEI` (1), `OPERATOR_MIN_BALANCE_WEI` (0), `WATCH_POLL_MS` (30000), `WATCH_MAX_HEADERS_PER_PASS` (200), `WATCH_SCRIPTS_PER_PASS` (100), `PORT`.
- **Commands:** `run` (default), `register-script <account> <index>`.
- **Routes:** `/healthz`, `/status`.

### reserves

- **Required:** `BITCOIN_RPC_URL`, `BTC_SECOND_SOURCE_URL`, `RESERVES_ATTESTER_KEY`, `DATABASE_URL`, `CHAIN_ID`, `RPC_ARCHIVE_URL`.
- **Optional:** `BITCOIN_RPC_USER`, `BITCOIN_RPC_PASSWORD`, `RPC_FALLBACK_URL`, `DEPLOYMENTS_JSON`, `RESERVES_INTERVAL_SEC` (600), `RESERVES_MAX_FEE_GWEI` (1), `RESERVES_MIN_BALANCE_WEI` (0), `PORT`.
- **Routes:** `/healthz`, `/status` (last result; `alert` when the sources disagree).
- It attests at `tip − minConf + 1` and only once the relay's `blockHashAt` equals that block. It stores
  the list in `reserve_snapshots` before sending the transaction.

### keepers

- **Required:** `CHAIN_ID`, `RPC_ARCHIVE_URL`, `KEEPER_PRIVATE_KEY`, `KEEPER_MAX_FEE_GWEI`.
- **Optional:** `RPC_FALLBACK_URL`, `DEPLOYMENTS_JSON`, `KEEPER_MIN_BALANCE_WEI` (0), `DATABASE_URL` (heartbeat only), `KEEPER_POLL_MS` (2000), `KEEPER_FUNDING_INTERVAL_SEC` (3600), `KEEPER_LIQ_BAND_BPS` (300), `KEEPER_RATE_PER_MIN` (120), `KEEPER_START_BLOCK`, `KEEPER_LOG_RANGE` (2000), `PORT`.
- **Routes:** `/healthz`, `/status` (keeper balance, last execution latency, queue depth, oldest order age, counters, last error).
- Keepers are permissionless. Anyone can run this service with their own key and RPC.

### custody (offline, not a Railway service)

```
pnpm --filter "@sablehood/custody..." run --if-present build
node custody/dist/cli.js fetch --rpc <url> --bridge <addr> --ledger <addr> --registry <addr> --from-block <n> --out pending.json
node custody/dist/cli.js build --pending pending.json --utxos utxos.json --change <reserve script hex> --fee-rate <sat/vB> --out payout
node custody/dist/cli.js check --pending pending.json --utxos utxos.json --psbt payout.psbt --plan payout.plan.json
```

`check` refuses (exit 1, every reason listed) when any of these is true:

- an input is not in the reserve UTXO list, or is not locked by a declared reserve script, or its `witnessUtxo` disagrees with the list;
- an output is neither a planned withdrawal nor a declared reserve script;
- a payout script is not the exact on-chain script;
- an amount is below `sats − maxFeeSats` or above `sats`;
- a withdrawal is not Pending, is paid twice, or the plan's vouts are not strictly increasing (the `provePayout` rule);
- the fee is above the sum of the withdrawals' `maxFeeSats` or above the fee-rate cap (`--max-fee-rate`, default 500 sat/vB).

`build` spreads the fee evenly across the withdrawals, capped per withdrawal at its `maxFeeSats`. The
reserve pays any remainder. `build` runs the same checker on its own output.

## Tests

Prerequisite for every command below: `pnpm install` and
`pnpm --filter @sablehood/btc --filter @sablehood/perps-math run build` (these two packages ship `dist/`).

| Command | Result |
|---|---|
| `pnpm --filter @sablehood/abi test` | 11 passed |
| `pnpm --filter @sablehood/api test` | 19 passed (route behaviour with no deployments/no DB via `inject`, CORS, rate limit, PII-free logs, BTC scan proxy + cache, cancel forwarding, spot quoting, env; `/v1/reserves` recompute on PGlite) |
| `pnpm --filter @sablehood/indexer test` | 11 passed (engine incl. reorg rollback on an in-memory store, Postgres store, env/log, **anvil integration**) |
| `pnpm --filter @sablehood/relayer test` | 23 passed (rate limits, fee cap, nonce manager, bumps, header batching, cancel intake, env) |
| `pnpm --filter @sablehood/keepers test` | 14 passed (freshness gating, backoff, liquidation prefilter + on-chain confirmation, funding cadence, market hours, adapter decoding, real TxSender path, env) |
| `pnpm --filter @sablehood/btc-watcher test` | 18 passed |
| `pnpm --filter @sablehood/reserves test` | 13 passed (fixed vector, independent keccak recomputation, ordering/duplicates/empty/odd, attestation planning, env) |
| `pnpm --filter @sablehood/custody test` | 13 passed (build, 2-of-3 test signing and finalisation, every refusal above, CLI round trip) |
| `node packages/abi/scripts/gen.mjs --check` | 35 ABIs up to date |
| `pnpm --filter @sablehood/api --filter @sablehood/indexer --filter @sablehood/relayer --filter @sablehood/keepers --filter @sablehood/btc-watcher --filter @sablehood/reserves --filter @sablehood/custody --filter @sablehood/abi run typecheck` | clean |

Total: 122 tests.

**Integration test** (`apps/indexer/test/anvil.integration.test.ts`; `pnpm --filter @sablehood/indexer test:integration`):
starts `anvil` and runs `forge script script/DeployLocalStack.s.sol --broadcast --unlocked` (no private
keys; anvil's unlocked accounts sign). It builds `deployments` from the broadcast file (real tx hashes
and blocks). Then it drives `requestAddress`, `registerScript`, `addReserveScript`, `submitHeaders`
(a mined block containing a deposit + 5 confirmations), `attest` (root per `docs/reserves-root.md`),
`proveDeposit` (mints) and `requestWithdrawal`. It runs the real `IndexerEngine` + `PgStore` and checks
the rows in `deposit_addresses`, `btc_deposits` (minted), `attestations`, `reserve_scripts`,
`relay_tip` and `withdrawals`. Finally it reorgs anvil (`evm_revert` + 2 new blocks) and checks that
the withdrawal row is rolled back while earlier rows survive.
It needs Foundry (`anvil`, `forge`; found via `FOUNDRY_BIN`, `~/.foundry/bin` or PATH) and a built
`packages/contracts/out`. Without them the test is skipped.

- Database: in-process **PGlite** by default. With `TEST_DATABASE_URL` it uses a real Postgres. That
  database must be disposable, because the test truncates the schema's tables.
- Run for this phase: passed on PGlite, and passed against a local **Postgres 16** cluster
  (`/usr/lib/postgresql/16/bin`, `initdb` + `pg_ctl` in a scratch directory,
  `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/sable_it`). On that run the store test and the
  integration test both used real Postgres (11/11).

**Docker:** no Docker daemon was available here, so the images were not built. Each Dockerfile's
install and build steps were run in a clean clone (`pnpm install --frozen-lockfile --prod=false
--filter "@sablehood/<app>..."` then `pnpm --filter "@sablehood/<app>..." run --if-present build`). All
six produced `apps/<app>/dist/main.js`. Each one then booted: `/healthz` returned 200, `/status`
reported `not-deployed`, and `indexer migrate` applied the migrations to Postgres 16.

## Railway deployment guide

One Railway project. Each service uses **root directory = repository root**, and its config-as-code
path is `apps/<app>/railway.json`. That file selects the Dockerfile, the `/healthz` health check, the
restart policy and the watch patterns. Add the **Postgres** plugin and set
`DATABASE_URL=${{Postgres.DATABASE_URL}}` on the services that use it.

| Service | Dockerfile / config | Start command | Env (required **bold**) |
|---|---|---|---|
| api | `apps/api/Dockerfile`, `apps/api/railway.json` | `node apps/api/dist/main.js` | **CHAIN_ID, CORS_ORIGIN**, RATE_LIMIT_PER_MIN, DATABASE_URL, RPC_ARCHIVE_URL, RPC_FALLBACK_URL, DEPLOYMENTS_JSON, BITCOIN_RPC_URL, BITCOIN_RPC_USER, BITCOIN_RPC_PASSWORD, BTC_SECOND_SOURCE_URL, BTC_API_BASE, BTC_NETWORK, RELAYER_URL |
| indexer | `apps/indexer/Dockerfile`, `apps/indexer/railway.json` (pre-deploy: `node apps/indexer/dist/main.js migrate`) | `node apps/indexer/dist/main.js` | **DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL**, RPC_FALLBACK_URL, START_BLOCK, DEPLOYMENTS_JSON, INDEXER_BATCH_SIZE |
| relayer | `apps/relayer/Dockerfile`, `apps/relayer/railway.json` | `node apps/relayer/dist/main.js` | **CHAIN_ID, RPC_ARCHIVE_URL, RELAYER_PRIVATE_KEY, RELAY_MAX_FEE_GWEI, RELAY_MIN_BALANCE_WEI**, DATABASE_URL, RPC_FALLBACK_URL, DEPLOYMENTS_JSON, RELAY_RATE_PER_MIN, RELAY_CANCEL_PER_ACCOUNT_PER_HOUR, RELAY_HEADER_BATCH, RELAY_POLL_MS |
| keepers | `apps/keepers/Dockerfile`, `apps/keepers/railway.json` | `node apps/keepers/dist/main.js` | **CHAIN_ID, RPC_ARCHIVE_URL, KEEPER_PRIVATE_KEY, KEEPER_MAX_FEE_GWEI**, KEEPER_MIN_BALANCE_WEI, DATABASE_URL, RPC_FALLBACK_URL, DEPLOYMENTS_JSON, KEEPER_POLL_MS, KEEPER_FUNDING_INTERVAL_SEC, KEEPER_LIQ_BAND_BPS, KEEPER_RATE_PER_MIN, KEEPER_START_BLOCK, KEEPER_LOG_RANGE |
| btc-watcher | `apps/btc-watcher/Dockerfile`, `apps/btc-watcher/railway.json` | `node apps/btc-watcher/dist/main.js` | **BITCOIN_RPC_URL, BTC_SECOND_SOURCE_URL, DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL**, BITCOIN_RPC_USER, BITCOIN_RPC_PASSWORD, BTC_NETWORK, RPC_FALLBACK_URL, DEPLOYMENTS_JSON, OPERATOR_PRIVATE_KEY, CUSTODY_XPUBS, OPERATOR_MAX_FEE_GWEI, OPERATOR_MIN_BALANCE_WEI, WATCH_POLL_MS, WATCH_MAX_HEADERS_PER_PASS, WATCH_SCRIPTS_PER_PASS |
| reserves | `apps/reserves/Dockerfile`, `apps/reserves/railway.json` | `node apps/reserves/dist/main.js` | **BITCOIN_RPC_URL, BTC_SECOND_SOURCE_URL, RESERVES_ATTESTER_KEY, DATABASE_URL, CHAIN_ID, RPC_ARCHIVE_URL**, BITCOIN_RPC_USER, BITCOIN_RPC_PASSWORD, RPC_FALLBACK_URL, DEPLOYMENTS_JSON, RESERVES_INTERVAL_SEC, RESERVES_MAX_FEE_GWEI, RESERVES_MIN_BALANCE_WEI |

All services also accept `PORT` (Railway sets it) and `LOG_LEVEL`. Use Railway's private networking for
`RELAYER_URL`, e.g. `http://relayer.railway.internal:8080`. Only the api needs a public domain.

Steps:

1. Create the project and add the Postgres plugin.
2. Add the six services from the GitHub repo with root directory `/` and config path
   `apps/<app>/railway.json`.
3. Set each service's variables from the table. The hot keys (`RELAYER_PRIVATE_KEY`,
   `KEEPER_PRIVATE_KEY`, `OPERATOR_PRIVATE_KEY`, `RESERVES_ATTESTER_KEY`) are separate EOAs that can
   never move BTC. Custodian Bitcoin keys and the guardian mnemonic are **never** set anywhere (6.4, 16).
4. Deploy the indexer first: its pre-deploy step applies the migrations.
5. A Bitcoin Core node (11.2: its own Railway service with a volume) is not part of this phase. Until one
   exists, btc-watcher and reserves report the source as unreachable and attest nothing.

**What works before contracts are deployed:** the api (`/healthz`, `/v1/status` with real RPC, Bitcoin
and DB checks; data routes answer `503 not-deployed`) and every service's `/healthz` and `/status`.
The indexer, relayer, keepers and reserves stay idle and report `not-deployed`. The btc-watcher still
checks and compares its Bitcoin sources.

## Environment names added beyond section 16

These are all optional except where section 16's lists imply them:

- `PORT`, `LOG_LEVEL`, `MIGRATIONS_DIR`, `TEST_DATABASE_URL` (tests)
- `INDEXER_BATCH_SIZE`
- `RELAY_RATE_PER_MIN`, `RELAY_CANCEL_PER_ACCOUNT_PER_HOUR`, `RELAY_HEADER_BATCH`, `RELAY_POLL_MS`
- `BTC_NETWORK`, `CUSTODY_XPUBS` (public keys), `OPERATOR_MAX_FEE_GWEI`, `OPERATOR_MIN_BALANCE_WEI`, `WATCH_POLL_MS`, `WATCH_MAX_HEADERS_PER_PASS`, `WATCH_SCRIPTS_PER_PASS`
- `RESERVES_INTERVAL_SEC`, `RESERVES_MAX_FEE_GWEI`, `RESERVES_MIN_BALANCE_WEI`
- `KEEPER_MIN_BALANCE_WEI`, `KEEPER_POLL_MS`, `KEEPER_FUNDING_INTERVAL_SEC`, `KEEPER_LIQ_BAND_BPS`, `KEEPER_RATE_PER_MIN`, `KEEPER_START_BLOCK`, `KEEPER_LOG_RANGE`
- `RELAYER_URL` (api); `BITCOIN_RPC_*` / `BTC_SECOND_SOURCE_URL` on the api (status probes only)
- `LOCAL_GOVERNOR`, `LOCAL_OPERATOR`, `LOCAL_ATTESTER`, `LOCAL_GUARDIAN`, `LOCAL_BTC_BLOCKS` (DeployLocalStack, local only); `FOUNDRY_BIN` (integration test)

## Known limits

- **Final ABIs (wave 3).** The keepers, the indexer and the relayer use the generated SablePerps,
  SableVault and PqGuard ABIs. Verified against `SablePerps.executeOrder`: on `ExecutionCheck.Expired`
  it cancels the order (reason Expired, execution fee to the keeper) rather than reverting, so the keeper
  settles expired orders with the same call. Indexer migration `0001_final_contracts` deletes rows of the
  provisional `positions` projection (rebuilt from the final events on re-index); `SablePerps.FundingToPool`
  is not projected separately (the same sats are `SablePool.Inflow(Funding)` in `pool_flows`).
  `SablePerpsViews` has no events and is not indexed.
- **Shared code across apps.** No new package was allowed, so `apps/indexer` (`./kit`, `./db`,
  `./schema`), `apps/relayer` (`./tx`), `apps/btc-watcher` (`./sources`) and `apps/reserves` (`./root`)
  export modules to the other apps. These are bundled by tsup. A `packages/service-kit` would be cleaner.
- **`pnpm-workspace.yaml`** gained `custody` so the CLI can depend on `@scure/btc-signer` and
  `@sablehood/btc`. That file was outside this phase's allowed paths.
- **Spot quotes** stay `501 not-configured` until V18/V19 give a verified QuoterV2 and token list
  (`apps/api/src/config/spot.ts`). Gas is reported per route but not netted against `amountOut`.
- **Liquidation prefilter** ignores funding and borrow (not emitted per position). The band
  (`KEEPER_LIQ_BAND_BPS`) absorbs the difference, and simulation of `liquidate` decides.
- **Bridge payouts spend reserves only (wave 3).** `provePayout` and `proveRefund` now take
  `prevTxs` and require every input of the proven tx to spend a registered deposit P2WSH or a declared
  reserve script (`docs/bridge-design-notes.md`). btc-watcher plans only txs whose inputs are ALL reserve
  outputs, stores the agreed previous txs in `btc_payouts.prev_txs`, and the relayer re-checks the rule
  against the indexer tables before submitting. Proven txs may draw on at most 64 distinct previous txs
  (`MAX_PREV_TXS`; the custody `check` command flags more).
- **Not exercised here:** Robinhood Chain RPCs and public Bitcoin APIs were unreachable from this
  build environment, so nothing ran against a live network. Docker images were not built (no daemon);
  their steps were run as described above.
