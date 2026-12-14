# Reserve UTXO set root (version 1)

`ReserveLedger.attest(btcHeight, blockHash, totalSats, utxoSetRoot)` commits to the exact list of
Bitcoin outputs the reserves job counted. This document is the normative definition of `utxoSetRoot`.
The single implementation is `apps/reserves/src/root.ts` (import it as `@sablehood/reserves/root`);
the api (`GET /v1/reserves`) and the web `/reserves` page recompute the root from the published list
with that module, and `apps/reserves/test/root.test.ts` checks it against an independent
implementation and the fixed vector below.

## What is counted

At each run (every `risk.bridge.reservesIntervalSec`, 600 s by default) the job:

1. Collects the reserve scripts: every deposit script registered in `DepositRegistry`
   (`0x0020 ‖ scriptHash`, P2WSH) plus every script declared with `ReserveLedger.ReserveScriptAdded`.
2. Reads the unspent outputs of those scripts from Bitcoin Core (`scantxoutset`) and from the second
   source (Esplora-compatible API), both at the same tip. Outputs with fewer than `SableBridge.minConf()`
   confirmations at that tip are dropped. If the two lists differ in any outpoint, value, script or
   height, nothing is attested and the job reports an alert on its status endpoint.
3. Attests at `btcHeight = tip − minConf + 1`, the block that has exactly `minConf` confirmations, and
   only once `BtcHeaderRelay.blockHashAt(btcHeight)` equals that block (internal byte order).

The list is therefore "outputs unspent at the observed tip that are at least `minConf` deep", labelled
with the height at which all of them are confirmed. An output spent between `btcHeight` and the tip is
not counted.

## Encoding

Each UTXO is `(txid, vout, value, script)`:

| field  | encoding in the leaf                                                                 |
|--------|--------------------------------------------------------------------------------------|
| txid   | 32 bytes in **display order** (as `bitcoin-cli` and explorers print it)               |
| vout   | 4 bytes, big-endian unsigned                                                         |
| value  | 8 bytes, big-endian unsigned, satoshis (0 ≤ value ≤ 2,100,000,000,000,000)            |
| script | 4-byte big-endian length, then the scriptPubKey bytes (at most 10,000 bytes)          |

```
leaf = keccak256(0x00 ‖ txid ‖ u32be(vout) ‖ u64be(value) ‖ u32be(len(script)) ‖ script)
node = keccak256(0x01 ‖ left ‖ right)
```

The `0x00`/`0x01` prefixes separate leaves from inner nodes, so an inner node cannot be presented as a
leaf.

## Order and tree shape

1. Sort by txid (the 32 display-order bytes, compared as unsigned bytes, equivalently lowercase hex
   strings) ascending, then by vout ascending.
2. Two entries with the same `(txid, vout)` are an error; the root is not defined for such a list.
3. Hash each entry to its leaf. While more than one node remains, pair nodes left to right; if a level
   has an odd count, its last node moves up to the next level unchanged (it is **not** duplicated, unlike
   Bitcoin's transaction Merkle tree).
4. The root is the last remaining node. A single UTXO's root is its leaf. The empty set's root is 32 zero
   bytes (`0x0000…0000`), and its `totalSats` is 0.

`totalSats` is the plain sum of `value` over the list.

## Fixed vector

Input (any order):

| txid             | vout | value (sats)      | script                    |
|------------------|------|-------------------|---------------------------|
| `bb` × 32 bytes  | 0    | 50,000,000        | `0020` ‖ `11` × 32        |
| `aa` × 32 bytes  | 1    | 1,000             | `0014` ‖ `22` × 20        |
| `aa` × 32 bytes  | 0    | 2,100,000,000,000,000 | `0020` ‖ `33` × 32    |

Sorted leaves:

```
aa…aa:0  0x130b321f89844391a590d310323ebec4265eced5714d82be97f8d37c02b10f6c
aa…aa:1  0x2370c26586d5fee55dd3c3524dc9e12e920def0b647bc15f1f6ce619fb8e6821
bb…bb:0  0xd32748e090c1ec76e93422800d943529bd7775ee6d7316ecac9edc0bb28bdd50
```

Root: `0xfbd16cd9feaa9cccb52dce5b7a28acaa813cee4e97c030bd7317c7ff163a30d0`
(= `node(node(leaf0, leaf1), leaf2)`), total 2,100,000,050,001,000 sats. The vector exercises ordering
by txid then vout and the odd-node rule; its total is not a realistic reserve.

The first leaf can be checked with Foundry's `cast`:

```
cast keccak 0x00$(printf 'aa%.0s' {1..32})00000000000775f05a07400000000022$(printf '0020')$(printf '33%.0s' {1..32})
```

## Where the list is published

The reserves job stores every attested list in `reserve_snapshots.utxos` (JSON: `txid` display order,
`vout`, `valueSats` as a decimal string, `script` hex, `height`) together with the root, total, height
and the attestation transaction. `GET /v1/reserves` returns the latest list; anyone can recompute the
root with the function above and compare it with `ReserveLedger.latestAttestation()`.

## Versioning

`ROOT_VERSION = 1`. Any change to the encoding, order or tree shape is a new version with a new
document section; old attestations keep their version-1 meaning.
