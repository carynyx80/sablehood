# Phase: Stage 2 Bitcoin stack (wave1/btc)

Date: 2026-12-14. Branch `wave1/btc` (from 96680ba).

## What was built

| Path | What |
|---|---|
| `packages/btc-ref/` | Python reference written from section 6.2 and the public Bitcoin spec: double-SHA256, header parsing, compact bits <-> target (rejects negative and overflowing encodings), Core-exact retarget (timespan clamp to [1/4, 4x], mul mod 2^256, cap at powLimit), chainwork `2^256 / (target + 1)`, median-time-past (11), Merkle root / proof / verify with odd-level duplication, stripped tx parsing (canonical CompactSize, segwit marker rejected, 64-byte tx rejected), script classification, P2WSH `sortedmulti(2, ...)` and `scriptHash = sha256(witnessScript)`, bech32 / bech32m / Base58Check, BIP-32 public derivation. `extract_sources.py` clones pinned public repositories, checks file hashes and cross-verifies; `gen_kat.py` writes `kat/btc.json`. |
| `kat/btc.json` | Known-answer tests. Mainnet data only from pinned public repositories (no Bitcoin API), every header PoW- and link-checked; synthetic cases are labelled. See `docs/verification/btc.md`. |
| `packages/btc/` | `@sablehood/btc`: verify-only TypeScript library (no signing, no keys). Header / PoW / retarget / chainwork / MTP / chain validation, Merkle, tx parsing, script classification, address validation and `addressToScript`, `deriveDepositAddress(xpubs[3], index, network)`. |
| `packages/contracts/src/bridge/BtcLib.sol` | Pure library: hashing, header field readers, compact decode / encode, retarget, work, Merkle verify (depth <= 24), CompactSize, stripped tx parse, P2WSH hash, withdrawal-script whitelist. |
| `packages/contracts/src/bridge/BtcHeaderRelay.sol` | Header relay from a retarget-boundary checkpoint: PoW, exact nBits (mainnet), MTP, chainwork fork choice with reorg, confirmations. `SIGNET_MODE` is an immutable; `BtcHeaderRelayMainnet` hard-codes it to `false`. |
| `packages/contracts/src/bridge/SableSats.sol` | ERC-20, 0 decimals, mint / burn only by the immutable bridge. |
| `packages/contracts/src/bridge/DepositRegistry.sol` | account -> index; operator registers `sha256(witnessScript)` once per index and per script. |
| `packages/contracts/src/bridge/ReserveLedger.sol` | Reserve attestations against relay-known blocks; `reserveHealthy()` = covered (supply + unpaid withdrawals) and confirmed (>= minConf) and fresh. |
| `packages/contracts/src/bridge/SableBridge.sol` | Deposit proofs (6.2 order), rolling mint limit, per-deposit and global caps, queue, over-cap record + refund proofs, withdrawals with payout SLA, batched payout proofs, guardian pauses with auto-expiry, governor-only unpause / params within risk.ts bounds. No admin mint. |
| `packages/contracts/test/bridge/` | Foundry unit, KAT, fuzz, invariant (B1-B6) and gas tests. |
| `docs/measurements/btc.json` | Gas measurements, labelled "local Foundry execution gas, not chain-measured". |

## Test commands and results (all run 2026-12-14)

```
# Python reference (venv: packages/btc-ref/.venv, pytest 8.3.4)
cd packages/btc-ref && .venv/bin/python -m pytest -q
  -> 101 passed

# KAT regeneration is deterministic (also asserted by a pytest case)
cd packages/btc-ref && .venv/bin/python -I gen_kat.py

# TypeScript
pnpm --filter @sablehood/btc build        -> ok (tsc)
pnpm --filter @sablehood/btc typecheck    -> ok
pnpm --filter @sablehood/btc test         -> 2 files, 187 passed

# Foundry (forge 1.5.1, solc 0.8.26), from packages/contracts
export PATH=/root/.foundry/bin:$PATH
forge test --offline                      -> 8 suites, 103 passed, 0 failed
FOUNDRY_PROFILE=ci forge test --offline   -> 8 suites, 103 passed, 0 failed
forge coverage --offline --report summary --no-match-coverage "test/"
```

Foundry suites: BtcLibTest 26, BtcHeaderRelayTest 16, SableBridgeTest 43, DepositRegistryTest 4,
SableSatsTest 2, ReserveLedgerTest 5, BridgeGasTest 1, SableBridgeInvariantTest 6.

Invariants (handler `BridgeHandler`: deposit, re-prove, mintQueued, withdraw, payout, pause, unpause,
warp, random attestation, transfer, rogue mint / burn):

| Profile | Runs x depth | Calls per invariant | Handler reverts |
|---|---|---|---|
| default | 256 x 64 | 16,384 | 0 |
| ci | 512 x 128 | 65,536 | 0 |

The campaign does real work: sampled 64-call runs proved 4 to 13 deposits, minted 2 to 3 times and proved
0 to 1 payouts. The handler checks B2 (rolling 24 h sum) and B5 (paused => no mint, no request) after every
call. With `FOUNDRY_INVARIANT_FAIL_ON_REVERT=true` the default campaign also passes with 0 reverts.

The 9 fuzz tests use inline `/// forge-config: default.fuzz.runs = N` (200 to 3000) because foundry.toml sets
`fuzz.runs = 10000` and several of them parse the ~1 MB KAT JSON or mine regtest blocks per run.

## Coverage (`forge coverage --offline`, plain, no `--ir-minimum` needed)

| File | Lines | Statements | Branches | Funcs |
|---|---|---|---|---|
| BtcHeaderRelay.sol | 100.00% (137/137) | 96.59% (198/205) | 85.71% (24/28) | 100.00% (18/18) |
| BtcLib.sol | 100.00% (157/157) | 97.46% (230/236) | 88.46% (46/52) | 100.00% (22/22) |
| DepositRegistry.sol | 100.00% (36/36) | 97.73% (43/44) | 91.67% (11/12) | 100.00% (6/6) |
| ReserveLedger.sol | 100.00% (53/53) | 100.00% (74/74) | 100.00% (11/11) | 100.00% (10/10) |
| SableBridge.sol | 98.38% (243/247) | 97.96% (336/343) | 96.61% (57/59) | 97.14% (34/35) |
| SableSats.sol | 90.91% (10/11) | 87.50% (7/8) | 100.00% (2/2) | 100.00% (5/5) |
| Total | 99.22% (636/641) | 97.58% (888/910) | 92.07% (151/164) | 98.96% (95/96) |

## Gas (local Foundry execution gas, not chain-measured; `docs/measurements/btc.json`)

| Case | Execution gas |
|---|---|
| submitHeaders, 1 real mainnet header (2017) | 133,620 |
| submitHeaders, 10 headers | 1,054,299 |
| submitHeaders, 100 headers | 10,283,638 |
| submitHeaders, 1 header at retarget boundary 4032 | 169,620 |
| proveDeposit, first ever mint (1 in / 2 out, depth 3) | 271,505 |
| proveDeposit, 1 in / 2 out, depth 3 | 191,905 |
| proveDeposit, 2 in / 2 out, depth 11 | 197,688 |
| proveDeposit, 10 in / 3 out, depth 3 | 198,786 |
| proveDeposit, 50 in / 10 out, depth 3 | 232,877 |
| proveDeposit, 200 in / 2 out (8.4 KB tx), depth 3 | 313,474 |
| provePayout, 1 withdrawal (2 reserve inputs, 1 previous tx) | 108,900 |
| provePayout, 10 withdrawals in one tx (2 reserve inputs, 1 previous tx) | 621,064 |

Regenerate with `WRITE_MEASUREMENTS=1 forge test --offline --match-contract BridgeGasTest` (without the variable
the test measures and asserts but writes nothing). The payout rows include the reserve-input check added in wave 3
(`docs/bridge-design-notes.md`, "Payout and refund proofs spend only reserve outputs").
All storage is cooled (`vm.cool`) before each measured call. The JSON also gives
`estimatedL2TxGas = execution + 21000 + calldata`; it excludes Robinhood Chain's L1 data component (V21).
At ~100k gas per header the relayer should batch, and a fresh relay far behind the tip needs many batches.

## Deploy wiring (for the deploy-script owner)

`ReserveLedger` and `SableSats` both take the bridge address, and the bridge checks both point at it
(`WiringMismatch`). Deploy from one EOA in this order: `DepositRegistry` (any nonce), then
`ReserveLedger` at nonce n with `predictedBridge = create(deployer, n + 2)` and `predictedSats = create(deployer, n + 1)`,
`SableSats` at n + 1, `SableBridge` at n + 2. `BridgeFixture.deployStack` is the reference sequence.

## Deferred / not done here

- Chain-measured gas (V21) and Bitcoin node / two-source runtime checks (V22): see `docs/verification/btc.md`.
- The checkpoint for a real deploy (height >= 100 deep at deploy time, from two sources) is a deploy-time step.
- No governor / deploy script / watcher / relayer / reserves job in this branch (other workstreams).
- foundry.toml unchanged.
