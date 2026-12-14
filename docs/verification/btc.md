# Verification: Bitcoin stack (V21, V22 and KAT data sources)

Date: 2026-12-14. Environment: sandboxed container; outbound network allows package registries and GitHub only.
No Bitcoin node, block explorer or Bitcoin data API was reachable, and none was used
(`kat/btc.json` -> `meta.bitcoinApiUsed: false`).

## Verdicts

| # | Item | Verdict | Notes |
|---|---|---|---|
| V21 | sha256 precompile cost on chain 4663; header verification gas | **deferred (partial)** | Local Foundry execution gas measured and recorded in `docs/measurements/btc.json` (labelled "local Foundry execution gas, not chain-measured"): about 134k gas for one header, 1.05M for 10, 10.3M for 100; proveDeposit 192k-313k. Robinhood Chain's precompile pricing and its L1 data fee component were not measured: RPC unreachable. Re-measure on testnet before publishing any cost figure. |
| V22 | Bitcoin node / two independent sources | **deferred (partial)** | Runtime sources (Core RPC + second source for watcher, relayer, reserves job) not set up or checked here. For the test data, "two sources" was met by pinned public repositories from independent projects, cross-checked byte by byte where they overlap (below). Several items have one source only; each is listed in "Shortfalls". |

The deploy checkpoint (header at a height divisible by 2016, >= 100 deep, with chainwork and the 10 prior
timestamps for MTP) must be read from two independent sources at deploy time and logged; nothing in this branch
picks it.

## Where the data came from

All files fetched 2026-12-14 by `packages/btc-ref/extract_sources.py`, which clones each repository at the
pinned commit, records the sha256 of every file it reads (`kat/btc.json` -> `meta.sources`), and fails if the
cross-checks below do not hold.

| Repository | Commit | Used for |
|---|---|---|
| github.com/bitcoin/bitcoin | 65800c81b1aa85d1e5f4b0a9d515891d38cc1d15 | `pow_tests.cpp` retarget cases, `arith_uint256_tests.cpp` compact cases, `test_kernel.cpp` txs (P2TR), `bench/data/block413567.raw`, `key_io_valid/invalid.json` addresses |
| github.com/btcsuite/btcd | 6097befacb9de3e10d25aa53bc5a3ddf5af2ead3 | `blk_0_to_14131.dat` (mainnet blocks 0..14131), `277647.dat.bz2` |
| github.com/bitcoinj/bitcoinj | 2e3122e47fca259373b162b4fd957e6b59f3bb69 | production checkpoints: header bytes and chainwork at every 2016th block |
| github.com/spesmilo/electrum | 4eb224f4b74108cfde8151a175f6d25050bd4f56 | mainnet `checkpoints.json`: hash of each epoch's last block and the next epoch's target |
| github.com/rust-bitcoin/rust-bitcoin | f7fd0dfe53633420da5d21b656c6b904c7a34848 | mainnet block 702861 (2500 txs, segwit + taproot era) |
| github.com/summa-tx/relays | 30704ab2c443a8a24bdb1228da1e453347f62d3b | headers around retarget 554400 |
| github.com/summa-tx/bitcoin-spv | fb2a61e7a941d421ae833789d97ed10d2ad79cfe | headers around retargets 556416..570528 |
| github.com/bitcoinjs/bitcoinjs-lib | 213563ff6b6ee363541449ebc0f6927d4d556921 | block fixtures (genesis cross-check) |
| github.com/bitcoin/bips | c1adae92e056679a24d0849d46a9909e5f3cbf93 | BIP-32 test-vector xpubs, BIP-350 bech32m vectors |

Every header in the KAT is checked for proof of work against its own nBits and, inside a chain, for its
link to the previous header. Every Merkle case is checked against the header's Merkle root.

## Cross-checks that passed

- bitcoinj and Electrum agree on the target of 436 epochs; bitcoinj chainwork steps match the work computed
  from those targets for 435 epochs.
- btcd blocks 0..14131: the headers at 2016, 4032, ..., 14112 are byte-equal to bitcoinj's checkpoints, the
  hashes of blocks 2015, 4031, ... equal Electrum's, and every header links to the previous one. So every early
  header (and, through its Merkle root, every early tx) is pinned by two projects besides btcd.
- Chainwork at 4032 recomputed from genesis equals bitcoinj.
- Retargets 554400..570528 (summa): first and next headers byte-equal to bitcoinj, last-block hash equal to
  Electrum.
- Core `pow_tests` cases 32256 (no clamp), 2016 (pow limit) and 68544 (lower clamp, real): expected nBits equal
  bitcoinj's header nBits and Electrum's target; first-block timestamps equal bitcoinj.
- Deposit derivation (20 cases from BIP-32 test-vector xpubs, 3-of-sortedmulti(2)): the Python reference, the
  TypeScript library and an independent implementation (PyPI `embit==0.8.0`, in a throwaway venv, not a
  dependency) produced identical addresses.
- The Python reference, the TypeScript library and the Solidity contracts each pass every KAT case for the
  functions they implement (101 pytest, 187 vitest; the Foundry tests read `kat/btc.json` directly for hashing,
  compact bits, retargets, chainwork, headers and chains, Merkle proofs, transactions, CompactSize and negatives;
  addresses and deposit derivation are off-chain only).

## KAT contents against the spec minimums

| Spec minimum | Delivered |
|---|---|
| >= 5 retarget boundaries incl. clamped | 20: 16 with full headers (2016..14112 capped at powLimit; 554400..570528 real changes), plus Core value cases 32256, 2016, 68544 (lower clamp, real) and 46368 (upper clamp, synthetic) |
| >= 20 consecutive headers around a boundary | 2025 headers 2017..4041 across 4032 (`chains.early`), plus 554400..554408 (`chains.late`) |
| >= 6 blocks with Merkle proofs (first, last, odd duplication) | 8 blocks: 0, 170, 546, 586 (3 txs, duplication), 2812, 277647 (213, duplication), 413567 (1557, duplication), 702861 (2500) |
| >= 10 raw txs of mixed types | 23: P2PK, P2PKH, P2SH, P2WPKH, P2WSH, P2TR, OP_RETURN outputs; 274-input and 272-output txs (0xfd CompactSize); legacy and segwit (stripped) |
| synthetic negatives | 6 headers, 11 txs (incl. 64-byte, non-canonical varints, segwit marker), 5 Merkle, 7 compact |

## Shortfalls (stated plainly)

- **No runtime two-source check (V22).** Nothing here talks to a Bitcoin node.
- **Single-source items** (authenticated by proof of work at mainnet difficulty, Merkle root and BIP-34 height,
  but not compared with a second project): block 413567 (Bitcoin Core only), block 277647 (btcd only),
  block 702861 (rust-bitcoin only), the P2TR transactions from Core's kernel tests, and the last-block
  timestamp of the 68544 retarget case (Core only).
- **Upper clamp is synthetic.** No real mainnet epoch hit the x4 upper clamp in the data available; the 46368
  case is Bitcoin Core's own test case, which Core marks "Not an actual block time". It is labelled `real: false`.
- **No real 0xfe / 0xff CompactSize** in any transaction found; those encodings are covered by synthetic cases
  only.
- **No signet data.** SIGNET_MODE is tested with synthetic regtest-difficulty chains only.
- The deposit xpubs are BIP-32 test vectors, not custodian keys.
