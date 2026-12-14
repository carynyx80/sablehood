# WOTS+ workstream: verification notes (2026-12-14)

None of these are [VERIFY] chain items. They are facts that were checked while building the WOTS+ lock.

1. **Keccak-256 is not SHA3-256.** Both implementations were checked against known values:
   - `keccak256("") = 0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470`
   - `sha3_256("") = 0xa7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a`

   Python uses `Crypto.Hash.keccak` (pycryptodome 4.8.0), not `hashlib.sha3_256`. TS uses `keccak_256` from `@noble/hashes/sha3.js` (2.5.0). Tests: `packages/wots-ref/tests/test_wots_ref.py::test_keccak_is_not_sha3` and `packages/wots/test/sanity.test.ts`.
2. **Independent agreement.** The Python reference was committed (36ff865) before any TypeScript was written. The TS library then reproduced every byte of `kat/wots.json` with no changes to either side: 12 roots, the 2,047-node hashes, and 288 signatures.
3. **TypeScript 5.7+ typing of WebCrypto.** `Uint8Array<ArrayBufferLike>` is not accepted as `BufferSource` by `crypto.subtle`. `vault.ts` copies the inputs into fresh `Uint8Array<ArrayBuffer>` values. This changes only the types, not the runtime behaviour.
4. **IndexedDB transaction lifetime.** In `IndexedDbLedger.claim`, the `add` is issued from the `get` request's success callback, not after an `await`. This keeps the read and the write in the same readwrite transaction in every engine.
5. **Library versions.** These were resolved here and are pinned in `pnpm-lock.yaml`: `@noble/hashes` 2.5.0, `@scure/bip39` 2.5.0, viem 2.58.13, vitest 2.1.9, fake-indexeddb 6.2.9 (test only). Python versions are listed in `packages/wots-ref/requirements.txt`.
