# Phase: web bridge, reserves and status (`wave3/web-bridge`)

Date: 2026-12-15. Branch `wave3/web-bridge`, cut from `claude/nifty-cannon-bps2pn` at 3d06f57. Merged up to
the branch tip, which includes b5da12f: `provePayout`/`proveRefund` now take `prevTxs`.

This phase connects `/bridge`, `/reserves` and `/status` in `apps/web` to the stage-2 Bitcoin bridge contracts
(BtcHeaderRelay, DepositRegistry, SableBridge, SableSats, ReserveLedger) and to the api (`/v1/status`,
`/v1/deposits`, `/v1/withdrawals`, `/v1/reserves`).

- Every chain read goes through `dualRead` (`src/lib/dualRead.ts`). Each snapshot is read from both RPCs at the
  lower of their two head blocks.
- A write button is enabled only when the reads it depends on are `agree`, the wallet is connected and the
  wallet is on the deployment's chain (`useSignGate`).
- The browser derives the deposit address from the published custody xpubs with `@sablehood/btc` and compares
  it with the script hash the operator registered. A deposit address is shown only if the two match.
- A BTC-side figure is shown only when the page can check it: the attested total and root from ReserveLedger,
  and a UTXO list the browser hashes itself. Anything it cannot check is labelled as not verified.
- All UI text lives in `packages/config/src/copy-bridge.ts` (`bridgeCopy`, `reservesCopy`, `statusCopy`).

## What was built

| Path | What |
|---|---|
| `src/lib/bridge/contracts.ts` | ABIs (`@sablehood/abi/generated`), the five addresses from the bundled deployment, the log `fromBlock`, and enum mappers for deposit and withdrawal states and mint blockers. |
| `src/lib/bridge/reads.ts` | `readOverview`, `readAccount`, `readReserves`, `readBlocks`, plus their dual-read wrappers. Deposits come from `DepositRecorded`/`QueuedDepositMinted`, withdrawals from `WithdrawalRequested`/`WithdrawalPaid`. The queue position is scanned from `withdrawalCursor`, at most 100 entries. Logs are read in one `getLogs` call, or in 10k-block chunks if that fails. |
| `src/lib/bridge/custody.ts` | Parses the `custody` entry of the deployment (below). Computes the key fingerprints in the browser. |
| `src/lib/bridge/deposit.ts` | `checkDepositAddress` returns one of `not-requested`, `awaiting-registration`, `no-descriptor`, `match`, `mismatch`. Also the `bitcoin:` URI. |
| `src/lib/bridge/amounts.ts`, `state.ts` | Sats input parsing, withdrawal address validation for the configured network, the problems that block a withdrawal, and the receive range. Pause expiry, token bucket (capacity = 24 h limit / 2), confirmations, overdue, queue position, coverage. |
| `src/lib/bridge/reserves.ts` | Parses a UTXO list, recomputes the root (`@sablehood/reserves/root`, docs/reserves-root.md), builds and checks inclusion proofs, and compares the result with the attestation. |
| `src/lib/bridge/api.ts`, `src/lib/statusApi.ts` | Api fetch with explicit states: `not-configured`, `unreachable`, `http-error`, `bad-shape`, `ok`. Zod schemas for the api's responses. |
| `src/lib/bridge/hooks.ts` | `usePolledDualRead`, `useBridgeWrite` (simulate, sign, wait for the receipt), `useSignGate`. |
| `src/lib/bridge/explorers.ts`, `mismatch.ts` | Explorer links from `NEXT_PUBLIC_BTC_EXPLORERS`; none are shown if it is unset. A local record of an address mismatch, which `/status` shows. |
| `src/features/bridge/*` | The framing from section 6.1 at the top of `/bridge`. An overview showing pause state with its automatic expiry, overdue and unhealthy alarms, the mint blocker, the token bucket meter and the relay tip. The deposit panel: request an address, see the derived address and descriptor, a QR code, limits. The deposit tracker: payments the api observed, a block confirmation check against the relay, proven deposits by state, minting a queued deposit, setting a refund address for an over-cap deposit. The withdraw panel: balance, amount, max fee, address check, review, burn, the list with queue position, overdue and Paid with the payout txid. Plus the custodial badge. |
| `src/features/reserves/ReservesWorkspace.tsx` | Reserve health from `ReserveLedger.reserveStatus`, with each condition shown separately. What is owed (supply + unpaid withdrawals) against what was attested. A UTXO list from `/v1/reserves`, or pasted, recomputed in the browser and compared with the on-chain root and total. An inclusion check for one outpoint. Attestation history as a chart and table. The custody descriptor with fingerprints. The declared reserve scripts. |
| `src/components/status/ApiStatus.tsx` | `/v1/status` split into sections: contracts, RPC, Bitcoin, database, services, balances, bridge. Shows the failure state (not configured, unreachable, rate limited, HTTP error, bad shape) instead of data. Includes the local mismatch notice. |
| `test/bridge.test.ts`, `test/reserves.test.ts` | Unit tests against `kat/btc.json` (xpubs, deposit addresses, valid/invalid addresses) and the reserves vector in docs/reserves-root.md (root `0xfbd16cd9…30d0`). |

### Custody descriptor interface (for the deploy script owner)

The page shows a deposit address only when `deployments/<chainId>.json` has a `custody` entry:

```json
"custody": {
  "threshold": 2,
  "xpubs": ["xpub…", "xpub…", "xpub…"],
  "roles": ["…", "…", "…"],
  "sourceUrl": "https://…",
  "asOf": "2026-…"
}
```

`roles`, `sourceUrl` and `asOf` are optional. With no entry, the page says the custody keys are not published
and shows no address. The descriptor is `wsh(sortedmulti(m,[fp]xpub/0/*,…))`, and index i is
`DepositRegistry.depositInfo(account).index`. No deployment in the repository has this entry yet.

### Shared files touched (additive)

- `apps/web/next.config.mjs`: the plain-http origin list for `connect-src` now also includes
  `NEXT_PUBLIC_API_URL`. `@sablehood/reserves` was added to `transpilePackages`.
- `apps/web/package.json`: added the dependencies `@sablehood/abi`, `@sablehood/btc`, `@sablehood/reserves`
  and `uqr`. `deps` now also builds `@sablehood/btc`. New script `e2e:bridge`.
- `apps/web/src/config/index.ts`: re-exports `copy-bridge`.
- `apps/web/src/app/(app)/bridge/page.tsx`: renders `<BridgeFraming />` under the page header.

## End-to-end harness (`e2e-bridge/`, `playwright.bridge.config.ts`)

- Ports: anvil 18645, api 18646, web 3471. Override with `E2E_ANVIL_PORT`, `E2E_API_PORT` and
  `E2E_BRIDGE_PORT`; `E2E_BRIDGE_REBUILD=1` forces a web rebuild. The harness refuses to start if a port is already taken.
- Chain id: the stack is deployed on anvil with chain id 31337 by `forge script DeployLocalStack --unlocked
  --offline`. The state is then dumped and loaded into a fresh anvil with `--chain-id 46630`, the stage-2 chain
  the app is built for. Changing the chain id of a running anvil makes signed transactions fail the chain check.
- Deployment: a temporary `DEPLOYMENTS_DIR` holds `46630.json` with a `custody` entry. The test xpubs come from
  `kat/btc.json`, so no key enters the repository. The web build goes to `NEXT_DIST_DIR=.next/e2e-bridge` and
  is rebuilt only when its inputs change. Next rewrites `tsconfig.json` and `next-env.d.ts` for a custom
  distDir, so the harness restores both after the build. Afterwards it regenerates the bundled deployments
  without the temporary directory.
- Wallet: a test-only EIP-1193 provider is injected with `page.addInitScript`. It forwards requests to anvil's
  unlocked accounts. No private key is in the tests or in the bundle.
- Bitcoin: headers with regtest difficulty are mined in-process and submitted to BtcHeaderRelay. Test
  transactions are stripped and unsigned, which is enough because the bridge checks inclusion and outputs, not
  signatures. The payout test spends the deposit output, sends change back to the deposit script, and passes
  the deposit transaction as `prevTxs` (b5da12f).
- Tests: 8 desktop flows (framing; deposit derive/confirm/prove/mint; reserves recompute and inclusion;
  withdraw to Paid; pause, then a queued deposit minted after unpause; over-cap; overdue alarm and `/status`
  red; mismatching registered script refused) and 3 phone layout checks (no horizontal overflow).

## Commands and results

Results on the final commit (2026-12-15):

- `pnpm --filter @sablehood/web typecheck`: clean.
- `pnpm --filter @sablehood/web test`: 8 files, 152 tests passed.
- `NEXT_PUBLIC_STAGE=2 pnpm --filter @sablehood/web build`: success. First load: `/bridge` 362 kB, `/reserves` 368 kB, `/status` 198 kB.
- `pnpm --filter @sablehood/web check:src`: 167 files clean. `node scripts/check-repo.mjs`: OK.
- `PATH=/root/.foundry/bin:$PATH pnpm --filter @sablehood/web e2e:bridge`: 11 passed (3.5 min).

## Open points

- No fee estimate source: the api has none, so the user enters a max fee and nothing is suggested.
- Observed (not yet proven) payments need the api database and btc-watcher. Without them the tracker says the
  data is not available, and the relay check by block hash still works.
- `/v1/reserves` needs the database. The e2e uses the paste path for the UTXO list.
- No deployment publishes custody xpubs for chains 4663 or 46630, so those builds show no deposit address.
  That is the intended refusal, not a bug.
- Explorer links assume `<base>/tx/<txid>` and `<base>/address/<addr>`.
- The mismatch report stays in the user's own browser (localStorage). It is not sent anywhere.
- `/bridge` first load is about 362 kB, mostly the Bitcoin and QR code.
- `provePayout` is permissionless. The UI only observes `WithdrawalPaid` and never submits payout proofs.
