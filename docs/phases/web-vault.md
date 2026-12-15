# Phase: web vault, proof and offline (`apps/web`, wave 3)

Branch `wave3/web-vault`. Wires `/vault`, `/proof` and `/offline` to the stage-1 contracts (SableVault,
WotsVerifier, SableVerifierRouter, SableKeys) through `@sablehood/abi` and signs with `@sablehood/wots`.
Nothing is deployed on 4663 or 46630, so in a normal build every contract-backed part of these screens shows
the honest "Not deployed on this network yet" state. The live flows were exercised against a local anvil.

## What was built

**Libraries (`apps/web/src/lib/vault/`)**, each with Vitest units in `apps/web/test/vault/`:

| File | What |
| --- | --- |
| `contracts.ts` | Resolve contract addresses from `deployments/<chainId>.json`; per-account storage scope. |
| `state.ts` | `readVaultSnapshot`: root, closed, exit state, exit nonce, used bitmap (4 words), used count, balances, immutable verifier and block timestamp, all at one block. Read through `dualRead` on both RPCs. |
| `digests.ts` | `localDigest` (`@sablehood/wots`) and `chainDigest` (the vault's own `withdrawDigest` / `rotateDigest` / `cancelDigest` views). `agreedDigest` returns the digest only when both RPCs agree and equal the local value byte for byte; otherwise `DigestCheckError` and nothing is signed. |
| `exit.ts` | Q7.3 state at a chain time, chain clock from the read block's timestamp, countdowns. |
| `keystore.ts` | The stored record: the Q5.9 backup (M encrypted with scrypt N=2^17 + AES-256-GCM), epoch and root. Backup file validation. |
| `session.ts` | Encrypt / decrypt, derive the epoch tree, epoch discovery (0..255) on restore, wipe. |
| `pending.ts` | "Signed, not confirmed": the exact transaction each one-time signature went into, for resend-only. |
| `errors.ts` | Vault custom-error names from simulation / call errors; wallet rejection. |
| `explain.ts` | Step-by-step Q5.7 verification (digits, checksum, pubSeed, leaf public key, 10-level Merkle path, root). Equal to `verify` on all 28 vectors (tested). |
| `vectors.ts` | The 28 vectors in the browser and via `eth_call`; "unavailable" is never "pass". |
| `offline.ts` | Input parsers and the signature export (public values only). |
| `tokens.ts`, `verifierInfo.ts`, `treeBuilder.ts` (+ `tree.worker.ts`) | Token metadata, vault-vs-router verifier and code hashes, Web Worker tree builds. |

**`/vault` (`features/vault/`).** Connect → dual-read status (signing off unless both RPCs agree) →
create a key (24 words shown once, one word typed back, password) or restore from 24 words or import a backup
file → tree built in a Web Worker with real progress → register the root → deposit (native, or ERC-20 with an
exact-amount approval; rebasing and Stock Token notes) → withdraw with a one-time key → key meter (on-chain
bitmap) and local ledger count → "Signed, not confirmed" tray with resend of the identical transaction →
rotate (old and new tree both sign; new epoch) → wallet-only exit: request (explicit confirmation), live
countdowns to `unlockAt` / `expiresAt` from chain time, pending-exit alarm (sound once per nonce, red notice),
cancel with a one-time key, execute when open (explicit confirmation) → closed account state with
`claimClosed` for tokens whose exit transfer failed → optional `SableKeys.announce`.
Every keyed action: next leaf (unused on chain and absent from the IndexedDB ledger, via `createSigner`) →
digest from both RPCs and `@sablehood/wots`, byte-equal → signature recorded in the ledger before use →
simulated with `eth_call` so refusals show the vault's error name → wallet → receipt.
Restore rule: restoring onto a device with no ledger for the root retires leaves `0..highestUsed+16` and asks
to rotate.

**`/proof` (`features/proof/`).** The 28 vectors in the browser (`@sablehood/wots`) and through the deployed
`WotsVerifier` by `eth_call` on both RPCs; a paste-in signature check that shows the whole recomputation and
the contract's answer; the vault's immutable `verifier()` beside the router's schemes 1 and 2, admin and
pending admin; keccak256 of the deployed code of every contract in the deployment file (no published build
hashes are bundled yet, the page says so); gas from `docs/measurements/pq-core.json` with its commit.

**`/offline` (`features/offline/`).** Generate or type a 24-word phrase, choose chain id / contract / epoch,
build the tree in a worker started while the page loaded (so it keeps working with the network off), sign a
digest with ledger protection, verify, download or copy the export, and run the 28 vectors locally.

### What is stored where

| Data | Where | Secret? |
| --- | --- | --- |
| Vault master secret M | localStorage, only as the encrypted Q5.9 backup (`vault:key:<chain>:<vault>:<account>`) | encrypted |
| 24-word phrase | never stored; in memory while typed or shown | yes |
| Unlocked M, seeds, tree | memory of the tab; M overwritten on lock and on leaving `/vault` | yes |
| One-time-key ledger (root, leaf, digest, time, tx hash) | IndexedDB (`sablehood-wots` for the vault, `offline-wots-ledger` for `/offline`) | no |
| Signed transactions awaiting confirmation | localStorage (`vault:signed:…`) | no (bound to account, root, leaf and action) |
| Guardian / offline phrase and tree | memory only; never stored, never sent; Forget clears it | yes |

The tree is rebuilt from the seeds after unlocking (about 1.4 s in Node 22 for 1,099,776 Keccak calls) instead
of persisting its 2,047 nodes encrypted, as Q5.9 suggests. The nodes are not secret; rebuilding avoids a second
encrypted store. See open points.

**Copy.** All strings are in `packages/config/src/copy-vault.ts` (`vaultCopy`, re-exported from `@/config`),
kept apart from `copy.ts` to avoid conflicts with the parallel wiring work.

**Shared-file edits (minimal, additive).** `apps/web/package.json` (deps `@sablehood/abi`, `@sablehood/wots`,
dev `fake-indexeddb`; `gen` also runs `scripts/bundle-kat.mjs` and builds `@sablehood/wots`; script `e2e:vault`),
`src/config/index.ts` (one export line), `scripts/bundle-deployments.mjs` (optional `DEPLOYMENTS_DIR`),
`next.config.mjs` (plain-http RPC origins from `NEXT_PUBLIC_RPC_*` are added to `connect-src`; https/wss were
already open), `tsconfig.json` (include `e2e-vault`), root `.gitignore` (`deployments/e2e/`),
`app/(app)/offline/page.tsx` (lead text).

## Tests

**Vitest** (`apps/web/test/vault/`, 11 files): every lib function above, including
`digests.test.ts`, which checks `localDigest` against every withdraw / rotate / cancel row of
`kat/digests.json`, and the dual-read agreement and mismatch refusals.

**Playwright, live** (`apps/web/e2e-vault/`, `pnpm --filter @sablehood/web e2e:vault`): `stack.mjs` starts
anvil (chain id 46630 so the testnet config applies), deploys with `packages/contracts/script/DeployStage1.s.sol`
from anvil's unlocked account 0 (`forge script --offline --unlocked`, no private key anywhere) into
`deployments/e2e/46630.json`, builds the app against `http://127.0.0.1:<port>` and `http://localhost:<port>`
as the two RPCs, and serves it. The wallet is a test-only EIP-1193 provider injected by Playwright that
forwards to anvil's unlocked accounts; it is not in `src` and not in the bundle.
`DeployLocalStack.s.sol` deploys only the stage-2 bridge stack, so it is not used here.

Specs: digest views of the deployed vault equal `@sablehood/wots`; `/proof` 28/28 in the browser and 28/28
through the deployed verifier, corrupted and valid vectors in the step-by-step check, vault verifier equals
router scheme 2; create key → set root → deposit → withdraw (recipient balance checked on chain, `isUsed`
checked) → lock / unlock; declined wallet → tray → resend; exit request → timers → cancel with a key →
request → warp 14 days → execute → closed (and still closed after reload); restore on a fresh profile →
17 leaves retired → rotate with leaf 17 (the new root's leaf 0 is spent as proof of possession) → withdraw with new leaf 1; one RPC down → "single", tampered RPC → "disagree", signing
off; `/offline` with all requests aborted and the context offline: generate, build, sign, export verifies,
reuse refused, 28 vectors, no request left the page, no storage contains the phrase.
Default suite additions (`e2e/vault-pages.spec.ts`): honest not-deployed states.

## Commands and results (2026-12-15)

| Command | Result |
| --- | --- |
| `pnpm --filter @sablehood/web typecheck` | exit 0 |
| `pnpm --filter @sablehood/web test` | 16 files, 184 tests passed (11 files under `test/vault/`) |
| `pnpm --filter @sablehood/web check:src` | `check-src: 153 files clean.` |
| `pnpm --filter @sablehood/web build` | exit 0; first load `/vault` 466 kB, `/proof` 344 kB, `/offline` 320 kB |
| `node scripts/check-repo.mjs` | `check-repo: OK (233 user-facing files, 211 production sources, 172 app sources scanned)` |
| `pnpm --filter @sablehood/web e2e:vault` (anvil + DeployStage1, Chromium) | 9 passed |
| `E2E_PROJECTS=desktop-chromium pnpm --filter @sablehood/web e2e` (after a normal rebuild) | 62 passed, 19 skipped, 0 failed (axe included) |

## Shared files touched

- `src/lib/dualRead.ts`: clients are created with `cacheTime: 0`, so every dual read pins the current head
  (viem otherwise reuses a block number cached for 4 s, and a read right after a confirmed transaction showed
  the old state).
- `next.config.mjs`: `http://` RPC origins from `NEXT_PUBLIC_RPC_PRIMARY/SECONDARY` are added to `connect-src`
  (only used by the local e2e stack; production RPCs are `https`).
- `scripts/bundle-deployments.mjs`: `DEPLOYMENTS_DIR` overrides the deployments folder (e2e only).
- `src/config/index.ts`: re-exports `vaultCopy` from `packages/config/src/copy-vault.ts` (new file).

## Open points

- Q5.9 asks to persist the 2,047 tree nodes encrypted; this build rebuilds the tree after unlock instead.
- The e2e build writes `apps/web/.next`, replacing a normal build; rebuild before running the default e2e.
- ERC-20 deposits (approve + deposit) are wired and unit-covered in parts, but the live e2e uses native ETH only;
  no ERC-20 test token is deployed by the stage-1 script.
- No published `docs/build-hashes.json` yet, so `/proof` shows live code hashes without a reference to compare.
- The "Signed, not confirmed" tray resends rotations, but a rotation resent after a reload cannot update the
  stored key record (the new tree is not in memory); the user restores with the phrase or backup (epoch discovery).
- Only Chromium was available, desktop viewport, for the live suite.
