# Phase: post-quantum core contracts (Stage 1, wave 2, `wave2/pq-core`)

These are the Appendix Q7 contracts on top of the WOTS+ KATs and the TS signer from `docs/phases/wots.md`.

## Built

| File | What |
|---|---|
| `packages/contracts/src/core/WotsVerifier.sol` | Q5.7 verifier: Yul inner loops, a single 96-byte `[pubSeed \| ADRS \| x]` scratch region reused per chain step, a 2,208-byte leaf-compression buffer (reused for the Merkle climb and the root hash), no allocation inside loops. Never reverts on bad input; returns false instead. Implements `IWotsVerifier` and `IKeyedVerifier` (`key = abi.encode(bytes32 root, uint32 leaf)`; a key that is not 64 bytes, or a leaf word ≥ 1024, returns false). |
| `packages/contracts/src/core/PqGuard.sol` | Abstract base holding the root / leaf / exit logic: setRoot rules, rootOwner / rootRetired / closed, 1024-bit used bitmap, `_consume`, the Q7.3 exit state machine with the drain-hole fix. It is parameterised by three digest tags. State changes happen only in internal functions, and the immutable verifier is its only external call. Hooks: `_beforeExitExecute` and `_payOutExit`. See `docs/pqguard-integration.md`. |
| `packages/contracts/src/core/SableVault.sol` | Q7.2 on PqGuard: every constant, immutable, mapping, event, error, function and view. Exits are best-effort per token: they tolerate tokens that return nothing (low-level call, first return word only, no unbounded copy), and a failing token keeps its balance and emits `ok=false`. `claimClosed`; `sweepSurplus` (owner only). No pause, no fee, no caps, deposits only into the caller's own account, `nonReentrant` on every state-changing entry point. |
| `packages/contracts/src/core/SableVerifierRouter.sol` | Q7.4 router (admin, two-step transfer, schemes set in the constructor). `verify` returns false when the scheme is unset, the verifier reverts, or the return is short. |
| `packages/contracts/src/core/EcdsaVerifier.sol` | Q7.4: `key = abi.encode(address)` (upper bits must be zero; signer ≠ 0), 65-byte `r‖s‖v`, rejects high-s and v ∉ {27, 28}, uses `ecrecover`. |
| `packages/contracts/src/core/SableKeys.sol` | Q7.5 public root directory (`announce`, `latestAnnounced`, `RootAnnounced`). |
| `packages/contracts/script/DeployStage1.s.sol` | Q7.6: WotsVerifier → EcdsaVerifier → Router(`ROUTER_ADMIN`, schemes 1 and 2) → SableVault(verifier, `VAULT_OWNER`) → SableKeys. Post-deploy checks, then writes `deployments/<chainId>.json` (`<chainId>.local.json` on 31337). |
| `scripts/build-hashes.mjs` | Q7.6 (Node + viem): `eth_getCode` at a recorded block, keccak per address, comparison with the forge artifacts with `immutableReferences` masked. Records immutable values (by name), compiler settings, and deploy txs and blocks from forge's broadcast receipts (`--update-deployment` writes them back to the deployment file). Writes `docs/build-hashes.json` (default) or `--out`. Exits 1 on mismatch. |
| `packages/contracts/test/core/*`, `test/gov/GovernorWotsE2E.t.sol` | The Q8 suites below. Test-only helpers are under `test/core/utils/`: KAT harness, test tokens, accept-all verifier for bookkeeping fuzz, margin-tag PqGuard inheritor, ffi signer base. |
| `docs/pqguard-integration.md` | How SablePerps inherits PqGuard (hooks, entry points, the "no open positions" rule). |
| `docs/measurements/pq-core.json` | Gas (local execution gas; see below). |

`foundry.toml` gains only `[profile.ffi]` (`ffi = true`). The default profile keeps `ffi = false`, and the suites that
need the signer skip themselves there (`vm.skip` in `setUp`).

## Commands (run 2026-12-14 in the build container, 4 vCPU)

```
export PATH=/root/.foundry/bin:$PATH
pnpm install && pnpm --filter @sablehood/wots build        # the ffi signer imports packages/wots/dist
cd packages/contracts

forge build --offline --ast --force                          # --ast (+ --force if out/ is cached): see "check-opcodes" below
forge test --offline                                         # default profile, no ffi
FOUNDRY_PROFILE=ffi forge test --offline                     # everything, with real TS signatures via vm.ffi
FOUNDRY_PROFILE=ffi FOUNDRY_FUZZ_RUNS=1000 FOUNDRY_INVARIANT_RUNS=64 \
  forge coverage --offline --match-path 'test/core/*' --no-match-coverage '(test|script|lib)/' --report summary
PQ_WRITE_MEASUREMENTS=true GIT_COMMIT=$(git rev-parse HEAD) FOUNDRY_PROFILE=ffi \
  forge test --offline --match-test test_gas_measurements    # writes docs/measurements/pq-core.json

cd ../.. && node scripts/check-opcodes.mjs && node scripts/check-repo.mjs
```

The ffi signer command (built by `test/core/utils/PqTestBase.sol`; the working directory is `packages/contracts`):
`node ../wots/bin/sign.mjs <master> <chainId> <contract> <epoch> <leaf> <digest>`, which returns `abi.encode(root, sig)`.
The test masters are `keccak256("sablehood test master A|B|C")` and `keccak256("sablehood test guardian master")`.
They are public and guard nothing.

### Results

| Run | Result |
|---|---|
| `forge test --offline` (default profile) | 25 suites: **222 passed, 0 failed, 8 skipped** (the 8 ffi suites), 2 m 45 s |
| `FOUNDRY_PROFILE=ffi forge test --offline` | 25 suites: **278 passed, 0 failed, 0 skipped**, 6 m 9 s |
| `node scripts/check-opcodes.mjs` (after `forge build --offline --ast`) | `12 deployed contracts clean` |
| `node scripts/check-repo.mjs` | OK |

PQ-core suites (ffi profile):

| Suite | Tests | Covers |
|---|---|---|
| `WotsKat.t.sol` | 5 | All **288** valid `kat/wots.json` signatures verify through both interfaces. Their digits, pubSeed, pkLeaf, merkleRoot and root match through `WotsVerifierHarness`. All **120** corrupted vectors fail. All **28** proof vectors give the expected result (14 true, 14 false). The 3 Q5.5 sanity vectors pass. |
| `DigestKat.t.sol` | 6 | Every withdraw / rotate / cancel row of `kat/digests.json`, read from the vault's views, with the vault deployed at `0x…c1` by `deployCodeTo` on the KAT chain id (`vm.chainId`) and `rootOf` set by `stdstore`. Every margin row, through a PqGuard inheritor with the margin tags at `0x…d1`. The tag hashes. The margin exit hook. |
| `SableVault.t.sol` | 64 | Unsigned unit tests: constructor, setRoot, deposit / depositNative / receive, requestExit, executeExit, claimClosed, sweepSurplus, views. Every revert and check order, and every event with exact arguments. |
| `SableVaultSigned.t.sol` | 19 | withdraw / rotateRoot / cancelExit with real signatures. Events, replay, binding of every digest field, leaf 1023 and 1024, bit not kept after `BadSignature`, pending exit cleared by rotation, stale-nonce cancel, cancel by anyone. |
| `ExitStateMachine.t.sol` | 21 | Every Q7.3 arrow and non-arrow, with warps to exactly `unlockAt − 1`, `unlockAt`, `expiresAt − 1` and `expiresAt`. In CLOSED, only `claimClosed` is allowed. |
| `VaultAdversarial.t.sol` | 13 + 3 | Reentrant ERC-20 on deposit, withdraw and exit. Reentrant ETH recipient on withdraw and exit. USDT-style no-return token. Fee-on-transfer token. Reverting token: the exit still closes with `ok=false`, then `claimClosed` after a fix. False-returning, garbage-returning and gas-burning tokens. The 32-token limit (a full exit with 32 tokens used 1,059,224 gas). Forced ETH is surplus. The owner cannot touch balances. Deposits are self-only. |
| `RouterEcdsaKeys.t.sol` | 10 + 5 + 1 | Router admin flow, events, and `verify` false on unset, reverting or short verifiers; routing to WOTS+ via a KAT vector. ECDSA high-s malleation, bad v, malformed keys and sigs; fuzz sign/verify. SableKeys. |
| `WotsFuzz.t.sol` | 8 × **10,000 runs** | Single-bit flip anywhere in the 2,500-byte signature, and flips in the digest or root. Lengths 0..6000 except 2500. Leaf ≥ 1024 (also with the header patched). Keyed leaf word ≥ 1024. Bad key length. Other leaf. Random signature. All return false. |
| `WotsFuzz.t.sol` (`WotsFfiFuzzTest`) | 1 × **256 runs** | Random digest, leaf and master signed by the TS signer verify (and the digest with bit 0 flipped does not). |
| `VaultFuzz.t.sol` | 5 × **10,000 runs** + 1 × 256 (ffi) | Leaf bitmap, leaf range, withdraw amounts, recipients and tokens (native and ERC-20), over-balance, deposit accounting. These use an accept-all test verifier so the bookkeeping can run at 10k. The ffi fuzzer runs real-signature withdraws over fuzzed amount, recipient, token and leaf. |
| `VaultInvariant.t.sol` | 6 invariants (I1–I6), **256 runs × depth 64** | Handler with 3 actors, 2 roots each, and 54 real signatures (plus 6 root probes) pre-generated in `setUp`. Actions: setRoot (own or foreign root), deposits, withdraw, replay of the last withdraw, requestExit, cancelExit by a random caller, rotate, warp, executeExit, claimClosed, donations and forced ETH, owner sweep. 16,384 calls per invariant, 0 reverts surfaced. |
| `GasPqCore.t.sol` | 1 | Gas measurements (below). |
| `test/gov/GovernorWotsE2E.t.sol` | 4 | Governor with the **real WotsVerifier**, a real guardian tree bound to the governor address, and a real 2-of-3 SableMultisig. Covers: propose → wrong-digest and wrong-leaf sigs refused → queue by a relayer → `eta − 1` reverts → execute at `eta` → used leaf refused. Also the bridge-class delay, guardian cancel, and guardian rotation (old and new trees sign, then the new tree approves and the old one is refused). |

`test/gov/GovernorWotsKat.t.sol`, which belongs to the governor workstream, now runs instead of skipping, because
`kat/digests.json` has `governor` rows.

**ffi speed.** One `sign.mjs` call takes about 1.7 s on a cold run (it builds the tree) and 0.23–0.29 s once the tree is
cached. Each ffi fuzzer therefore runs 256 cases, about 70 s each. This is set by inline config
`/// forge-config: ffi.fuzz.runs = 256`. The pure-Solidity fuzzers run 10,000 cases.

## Coverage (`forge coverage`, ffi profile, PQ-core suites)

| Contract | Lines | Statements | Branches | Functions |
|---|---|---|---|---|
| `WotsVerifier.sol` | **100.00 %** (71/71) | 100.00 % (95/95) | **100.00 %** (4/4) | 100.00 % (9/9) |
| `SableVault.sol` | **98.15 %** (106/108) | 98.29 % (115/117) | **90.91 %** (20/22) | 100.00 % (23/23) |
| `PqGuard.sol` | 98.98 % (97/98) | 99.12 % (113/114) | 95.45 % (21/22) | 100.00 % (17/17) |
| `EcdsaVerifier.sol`, `SableVerifierRouter.sol`, `SableKeys.sol` | 100 % | 100 % | 100 % | 100 % |

The 3 uncovered lines and branches are the `!closed → AccountClosed` checks in `deposit`, `depositNative` / `receive`
(SableVault lines 75 and 94) and `_requestExit` (PqGuard line 192). Q7.2 lists them after `rootOf ≠ 0`. A closed
account always has `rootOf == 0`: `_executeExit` zeroes it and `_setRoot` refuses closed accounts, which is
invariant I4. So these checks can never fire, and the closed account gets `NoRoot` first, as tested. They are kept
because the spec lists them in that order. Every reachable branch is covered. SableVault's branch figure is below
the 95 % target only because of these two unreachable branches.

## Gas (`docs/measurements/pq-core.json`, commit 22baf4c)

This is **local execution gas**: the `gasleft()` delta around one external call from the test contract, with solc 0.8.26,
optimizer 10,000 runs, via_ir off, evm cancun. It excludes the 21,000 intrinsic gas, the calldata bytes gas and
Arbitrum's L1 data component. The L1 data component is **V12**, deferred to the fork run, which needs the Robinhood
Chain RPC, and that host is not reachable from this container. Vault operations are measured from the same fresh
state each time.

| Operation | Gas |
|---|---|
| verify, best (all-`f` digest) | 31,956 |
| verify, worst (all-`0` digest) | 164,966 |
| verify, average of 32 random digests (min / max) | 98,091 (89,086 / 111,469) |
| withdraw ERC-20 / native | 167,619 / 137,160 |
| rotateRoot (two verifies) | 313,857 |
| requestExit / cancelExit | 76,379 / 131,402 |
| executeExit (2 tokens) | 120,864 |
| setRoot / first ERC-20 deposit | 54,651 / 102,849 |

## Local deploy and build-hash check (anvil, chain 31337; not committed)

```
anvil --port 8547 &
mkdir -p deployments
cd packages/contracts
ROUTER_ADMIN=0x7099…79C8 VAULT_OWNER=0x3C44…93BC GIT_COMMIT=$(git rev-parse HEAD) \
  forge script script/DeployStage1.s.sol --offline --rpc-url http://127.0.0.1:8547 --broadcast --private-key <anvil key 0>
cd ../.. && node scripts/build-hashes.mjs --rpc http://127.0.0.1:8547 --deployment deployments/31337.local.json \
  --out <scratch>/build-hashes.anvil.json --update-deployment
```

The script wrote `deployments/31337.local.json`. `build-hashes.mjs` then reported MATCH for all 5 contracts at
block 1, with `allMatch: true`, and wrote the 5 deploy tx hashes and blocks back into the deployment file. The
SableVault immutables were read back by name: `PqGuard.verifier` = the WotsVerifier address, the three tags,
`SableVault.owner`. A negative run with two addresses swapped reported 2 MISMATCH and exited 1.

No deployment file and no `docs/build-hashes.json` were committed. Nothing is deployed on 4663 or 46630.

## Notes and findings

- **check-opcodes needs ASTs.** `scripts/check-opcodes.mjs` selects artifacts by `art.ast.absolutePath`. Plain
  `forge build --offline` artifacts in this repo have no `ast` key, so the script reports "0 deployed contracts
  clean" and passes vacuously. Run `forge build --offline --ast --force` first (`--force` because a cached build without ASTs is otherwise reused; CI should do the same, or set `ast = true`).
  `build-hashes.mjs` also uses the ASTs, to name immutables.
- `deployments/` must exist before running the deploy script, because forge's fs permission check refuses to create it.
- The deploy script cannot know tx hashes during execution. `build-hashes.mjs --update-deployment` fills them in from
  `packages/contracts/broadcast/DeployStage1.s.sol/<chainId>/run-latest.json`.
- Choices the spec leaves open:
  - `claimClosed` with zero balance reverts `ZeroAmount()`.
  - The vault constructor refuses a zero verifier or owner with `ZeroAddress()`.
  - `transferAdmin(0)` cancels a pending admin transfer.
  - The router constructor takes the initial `(scheme, impl)` list, so the deployer need not be admin.
  - `SableKeys.announce` accepts any value, including 0.
- ERC-20 exit transfers forward all remaining gas, as the spec says for native. A token that burns all of it still
  leaves 1/64 of the gas for the rest of the loop. This was tested with 30M gas: the exit closes with `ok=false`.
- During some forge runs the agent proxy logged refused connections to `rpc.mainnet.chain.robinhood.com`. No file in
  `packages/contracts` references that host, and no test depends on it. It appears to be forge's own lookup for
  chain id 4663, which the KAT tests select with `vm.chainId`.

## Not done here

- Fork tests on 4663 (real WETH, USDG and Stock Tokens; V5, V7) and the L1 data gas component (V12): the RPC host is
  not reachable from this container.
- Slither, solhint and Halmos (Q8 static analysis): not run in this phase. `forge fmt` was applied to all new files.
- `docs/build-hashes.json` for a real chain: there is no real deployment yet.
