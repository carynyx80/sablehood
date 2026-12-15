# Phase: WOTS+ cross-language lock (Python ref + KATs + `@sablehood/wots`)

Stage 1, build phase 2 (section 18): Python WOTS+ reference, known-answer tests, TypeScript library.
The Solidity `WotsVerifier` is a separate workstream; it consumes the files in `kat/` and `packages/wots/bin/sign.mjs`.

## What was built

| Path | What |
|---|---|
| `packages/wots-ref/wots_ref.py` | Python reference written from Appendix Q5 only (keygen, digits, sign, verify, root). Committed on its own before any TypeScript (Q10.1). |
| `packages/wots-ref/gen_kat.py` | Deterministic generator for the three KAT files. |
| `packages/wots-ref/tests/` | pytest: Q5.5 sanity vectors, Keccak-256 vs SHA3-256, ADRS/ctx layout, sign/verify, bit-flip rejection, malformed input, and checks of the committed KAT files (including byte-identical regeneration). |
| `kat/wots.json` | 12 trees, 288 full signatures, 120 corrupted vectors, 3 sanity vectors (Q10.2). |
| `kat/proof-vectors.json` | Exactly 28 vectors for /proof (Q10.3). |
| `kat/digests.json` | Tag hashes and withdraw/rotate/cancel (Q6) plus margin-withdraw/margin-rotate/margin-cancel/governor (section 4.4) digests, with inputs and the full `abi.encode` bytes. |
| `packages/wots/` | `@sablehood/wots`: TS strict, ESM, built with `tsc` to `dist/`. |
| `packages/wots/src/worker.ts` | Web Worker entry (`new Worker(new URL("@sablehood/wots/worker", import.meta.url), {type: "module"})`); `buildTreeInWorker()` is the main-thread client. |
| `packages/wots/bin/sign.mjs` | Node CLI for Foundry `vm.ffi`. |

### `@sablehood/wots` exports (Q9)
- `digits(m)`, `checksum`, `adrs(fields)`, `adrsBigInt`, `deriveSeeds(M, chainId, vault, epoch)`, `ctxBytes`
- `buildTree(seeds, onProgress)` → `{root, merkleRoot, pubSeed, nodes}`; `treeFromNodes(pubSeed, nodes, expectedRoot?)` rebuilds and re-validates a persisted tree; `treeNode(tree, h, i)`
- `sign(tree, skSeed, leaf, m)` (pure), `verify(m, root, leaf, sig)` (never throws)
- `createSigner({tree, skSeed, ledger})` → `signLeaf`, `nextLeaf`, `signNext`, `markBroadcast`, `unconfirmed`, `retireForRestore`; `retireForRestore(ledger, root, highestUsedOnChain)`; `discoverEpoch({...})`; errors `LeafAlreadySignedError`, `LeafRetiredError` (subclass), `TreeExhaustedError`
- Ledgers: `Ledger` interface, `MemoryLedger` (Node/tests/CLI), `IndexedDbLedger` (browser)
- Digests: `withdrawDigest`, `rotateDigest`, `cancelDigest` (`{vault, ...}`), `marginWithdrawDigest`, `marginRotateDigest`, `marginCancelDigest` (`{perps, ...}`), `govDigest`, and the seven tag constants
- `mnemonic.generate/toEntropy/fromEntropy`, `vault.encrypt/decrypt`, `DecryptError`, `SCRYPT_N/R/P`
- `buildTreeInWorker(worker, seeds, onProgress)`

### Signer discipline (Q5.9) as implemented
- `Ledger.claim(entry)` is an atomic insert-if-absent. `IndexedDbLedger` does the get and the add inside one readwrite transaction (with `durability: "strict"`). It resolves only after the transaction has committed. IndexedDB serialises overlapping readwrite transactions, so two tabs cannot both claim a leaf.
- `signLeaf(leaf, m)` works in this order:
  1. If an entry with a different digest exists, it throws `LeafAlreadySignedError`. If the leaf is retired, it throws `LeafRetiredError`.
  2. It signs, then verifies the signature against the tree root. A wrong `skSeed` throws, and nothing is written.
  3. It claims the ledger entry, and returns the signature only after the claim has committed.
  4. If the leaf already has an entry with the same digest, it returns the identical signature (signing is deterministic).
- Inside one signer, operations are serialised. A concurrent test confirms that exactly one of three different digests on the same leaf succeeds.
- `nextLeaf(usedOnChain)` returns the lowest leaf that is not used on chain and has no ledger entry. Retired and signed entries both count as present.
- `unconfirmed(usedOnChain)` returns the "Signed, not confirmed" tray: entries that have a digest but are not yet used on chain.

## Test commands and results (run 2026-12-14 in the build container, 4 vCPU)

```
# Python reference + KAT checks
cd packages/wots-ref && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest -q tests          # 47 passed in 41.93s

# Regenerate KATs (deterministic; must leave `git diff kat/` empty)
packages/wots-ref/.venv/bin/python packages/wots-ref/gen_kat.py   # ~24 s wall with 4 worker processes

# TypeScript
pnpm --filter @sablehood/wots build          # tsc -p tsconfig.build.json → dist/
pnpm --filter @sablehood/wots typecheck      # clean
pnpm --filter @sablehood/wots test           # builds, then vitest: 11 files, 147 tests passed (~15 s)
```

The Vitest suites cover:
- `kat-master-{0,1,2}`, all 12 trees:
  - seeds, ctx, root, merkleRoot and pubSeed;
  - keccak of all 2,047 nodes;
  - pkLeaf of the 6 leaves;
  - all 288 signatures, re-signed byte-for-byte and verified;
  - all 120 corrupted vectors, which must fail.
- `proof-vectors`: all 28 vectors.
- `digests`: every row in `kat/digests.json` (7 sections) and the tag hashes.
- `sanity`: the three Q5.5 vectors, Keccak vs SHA3, ADRS/ctx layout, a check that the tags match `packages/config/src/crypto-tags.ts`, and malformed input passed to `verify`.
- `signer`: run against both `MemoryLedger` and `IndexedDbLedger` (via fake-indexeddb). Covers:
  - refusal of a second digest on a used leaf, including from a second signer instance;
  - idempotent re-sign of the same digest;
  - the concurrency case;
  - a wrong skSeed, which must write nothing;
  - next-leaf picking;
  - the restore rule (including `null` and the clamp at 1023);
  - the broadcast tray;
  - IndexedDB persistence across reopen, and `treeFromNodes` tamper detection;
  - epoch discovery (finds epoch 1 for the KAT tree; returns null after trying 256 epochs, 0..255).
- `vault`:
  - round trip and the backup JSON fields;
  - fresh salt and IV on every encrypt;
  - wrong password or a tampered ciphertext raises `DecryptError`;
  - bounds on hostile parameters;
  - one round trip at the default N=2^17.
- `mnemonic`: BIP-39 256-bit vectors (`abandon…art`, `zoo…vote`), round trip, and rejection of bad input.
- `worker`: runs `src/worker.ts` against a stand-in worker scope. It checks the KAT root, that progress is monotone (at most one message per 1%), that the node buffer is transferred, and error reporting.
- `cli`: `bin/sign.mjs` output decodes to the KAT root and signature, on a cold run and on a cached run; bad arguments exit non-zero.

## Sizes and timings (measured here)

| Item | Value |
|---|---|
| `kat/wots.json` | 2,246,269 bytes (full signatures for every tree × leaf × digest, so no subsetting was needed) |
| `kat/proof-vectors.json` | 149,258 bytes |
| `kat/digests.json` | 19,460 bytes |
| Python: one tree + 1 sign/verify (pycryptodome keccak) | 6.6 s |
| `gen_kat.py`, all three files | ~24 s wall (4 processes) |
| TS `buildTree` (Node 22, @noble/hashes keccak_256) | 1.3–1.7 s per tree (Vitest timings) |
| `bin/sign.mjs` | 1.7 s cold (builds the tree), 0.29 s cached |
| scrypt N=2^17, r=8, p=1 (`vault.encrypt`, Node 22) | 552 ms |

## Spec ambiguities and how they were resolved (Python and TS agree on all)

1. **Q10.2 `k` in `keccak256("sablehood kat digest " ‖ u32(k))`.** The spec does not define `k`. Here `k` is the leaf being signed, so the "keccak" digest differs per leaf. This is recorded in `kat/wots.json` `meta.digestFormula`.
2. **Trailing spaces.** The KAT tags are used exactly as written in Q10.2, with the trailing space: `"sablehood kat master "` and `"sablehood kat digest "`.
3. **`kat/wots.json` shape.** It has a flat `trees` array, a flat `signatures` array and a flat `corrupted` array, which keeps parsing simple in Foundry and TS.
   - Tree order is masterIndex → chainId → epoch.
   - Large numbers are never emitted as JSON numbers.
   - `nodesKeccak` locks the full 2,047-node layout.
   - The corrupted vectors are not enumerated by the spec. Q8 requires "every corrupted vector fails", so each tree's leaf-511 keccak-digest signature is corrupted in 10 documented ways.
4. **`kat/proof-vectors.json` layout.**
   - #1–#14 are valid. #(14+k) is #k with the lowest bit flipped at the k-th position listed in Q10.3, in the spec's order.
   - "leaf header byte 3" means signature offset 3. Byte offsets inside the signature follow the Q5.6 layout.
   - "digest byte 0" and "expected root byte 31" corrupt the `digest` and `root` fields, not the signature.
   - Valid #k uses KAT tree (k−1) mod 12, a leaf from the 6 listed leaves, and digest (k−1) mod 4. The exact formula is in `meta.selection`, and the 14 combinations are distinct.
   - Each row has exactly `{no, corruption, expected, digest, root, leaf, sig}`.
5. **`govDigest` types.** The spec does not give types for `proposalId` and `eta`. Both are encoded as `uint256`. `callData` enters the hash as `keccak256(callData)`, as written in the spec.
6. **`kat/digests.json` inputs.** All inputs are fixed and synthetic:
   - vault `0x…c1`, perps `0x…d1`, governor `0x…e1`;
   - addresses `0x1111…`, `0x2222…`, `0x3333…`, `0x4444…` and `0x5555…`;
   - roots taken from the KAT trees;
   - edge values `amount = 2^256−1`, `exitNonce = 2^64−1` and `leaf = 1023`, plus native token `address(0)`.
   `uint` values that can exceed 2^53 are written as decimal strings.
7. **`nodes`.** This is a flat `Uint8Array` of 2,047 × 32 bytes in level order: `node(0,0..1023)`, then `node(1,0..511)`, …, then `node(10,0)`.
8. **Progress units.** `onProgress(done, total)` counts Keccak calls, with total = 1,099,776 per tree. This makes the progress real rather than per-leaf.
9. **Restore rule when nothing is used on chain.** `highestUsedOnChain = null` is treated as −1, so leaves 0..15 are retired. Retired leaves are stored as ledger rows with `digest: null, retired: true`, and existing rows are never overwritten.
10. **Backup file.**
    - `salt`, `iv` and `ct` are lowercase 0x-hex, following Q4. `ct` includes the 16-byte GCM tag. The IV is 12 bytes.
    - The password is NFKC-normalised. No AAD is used: the backup carries `account/chainId/vault` as plain metadata, as in the spec's format.
    - `decrypt` accepts N only as a power of two ≤ 2^20 (plus bounds on r and p), so a hostile file cannot request unbounded memory.
    - The `N` option exists for tests only. The default is 2^17.
11. **Digest function signatures.** They take one object: `{vault, chainId, account, ...}` for vault digests and `{perps, ...}` for margin digests.
12. **`bin/sign.mjs`.**
    - It imports `../dist`, so build first.
    - It caches only public tree nodes, under `<os.tmpdir()>/sablehood-wots-cache/<keccak(skSeed‖pubSeed)>.nodes`, and re-validates every internal node when it loads them.
    - It uses no ledger and is for public test seeds only.

## Not done here / handed to other workstreams
- Q5.9 asks for the 2,047 nodes to be stored encrypted in IndexedDB. The library provides the nodes and `treeFromNodes()` for validated restore. The encrypted at-rest store itself (and its key handling) belongs to the web app (`apps/web`).
- The Solidity `WotsVerifier`, the Foundry KAT tests and the `vm.ffi` fuzz tests belong to the contracts workstream.
- The CI `kat-consistency` job (regenerate, then `git diff --exit-code kat/`) is not wired here. The pytest `test_regeneration_is_byte_identical` performs the same check locally.
