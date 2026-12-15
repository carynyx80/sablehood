# Bitcoin bridge: design notes and interpretations

Decisions made while implementing section 6 where the spec left room, or where the code is stricter than the
text. Each one is covered by tests in `packages/contracts/test/bridge/`.

## Rolling mint limit (B2)

A token bucket with capacity `mintLimitPer24hSats / 2`, refilled linearly over 24 h. Any 24 h window can then
mint at most the starting level plus one full refill, which is at most `mintLimitPer24hSats`, so B2 holds
strictly for every window and not just for fixed days. Consequences:

- One deposit can mint at most half the daily limit, so `perDepositCapSats <= mintLimitPer24hSats / 2` is
  enforced as a parameter bound (`ParamOutOfBounds(9)`).
- `setParams` settles the bucket at the old rate and clips it to the new capacity.
- Deposits above the available capacity are queued (not partially minted) and minted later by `mintQueued`.

## Deposit handling

- Checks run in the section 6.2 order: confirmations, 64-byte tx rejection, proof depth, Merkle inclusion,
  stripped-tx parse, vout range, P2WSH, registered script, not already proven, minimum.
- Below-minimum deposits **revert** (nothing is recorded); the funds stay at the deposit address for the
  custodians to handle off-chain. Over-cap deposits are **recorded** (`OverCap`) and never minted; the depositor
  sets a refund script once and anyone proves the refund payout.
- Pause, an overdue withdrawal, the rate limit, the supply cap and an unhealthy reserve **queue** a deposit
  rather than revert it, in that order of precedence (`mintBlocker`).
- Merkle duplication (CVE-2012-2459): a duplicated last leaf also verifies at its twin index. This cannot
  double-mint because deposits are keyed by `(txid, vout)`, not by position.

## Reserve health

`reserveHealthy()` follows the spec exactly: latest attestation covers `totalSupply + unpaidWithdrawalSats`, its
block has >= `minConf` confirmations on the relay's best chain, and it is no older than `maxAttestationAge`.
Queued and over-cap sats are not counted as liabilities (no tokens exist for them).

## Withdrawals and payouts

- Allowed scripts: P2WPKH, P2WSH, P2TR, P2PKH, P2SH (exact templates). `maxFeeSats < sats`.
- `provePayout` takes a batch of withdrawals paid by one tx; vouts must be strictly increasing, and every
  `(txid, vout)` can be used once across payouts and refunds. The tx must spend only reserve outputs (next
  section).
- Overdue tracking uses a cursor over the oldest possibly-pending id. `anyOverdue()` scans at most 256 ids and
  answers `true` (conservative: minting queues) if more than 256 paid withdrawals sit ahead of the cursor until
  `syncWithdrawalCursor` is called. `provePayout` advances the cursor automatically.

## Payout and refund proofs spend only reserve outputs

`provePayout(ids, blockHash, rawTx, merkleProof, txIndex, vouts, prevTxs)` and
`proveRefund(depositId, blockHash, rawTx, merkleProof, txIndex, vout, prevTxs)` take one extra argument:
`prevTxs`, the stripped serializations of the transactions whose outputs the proven transaction spends. Every
input of the proven transaction must spend an output that pays a reserve script, or the proof reverts.

- **Why.** Without this check any confirmed transaction with an output to the withdrawal script, at least
  `sats - maxFeeSats`, marked the withdrawal `Paid` (and an over-cap deposit `Refunded`). A withdrawer, or anyone,
  could pay the address from coins outside the reserve. `unpaidWithdrawalSats` then dropped, so the reserve
  liabilities (`SableSats.totalSupply() + unpaidWithdrawalSats`) no longer matched the BTC the custodians still
  held for that withdrawal, and the payout SLA stopped tracking what the custodians actually paid.
- **Which scripts count as reserve.** Exactly the set the reserves job counts (`docs/reserves-root.md`, step 1):
  a P2WSH output whose witness-script hash is registered in `DepositRegistry` (`accountOf(hash) != 0`), or an
  output whose script was declared with `ReserveLedger.addReserveScript` (`isReserveScript(keccak256(script))`).
  Both registries are write-once, so a script that was reserve when it was funded is still reserve when spent.
- **All inputs, not "at least one".** The custody guard (`custody/src/check.ts`) already refuses to sign a PSBT
  with any input that is not a listed reserve UTXO, so honest payouts always pass. Requiring one reserve input
  would still let a dust reserve input sit next to outside coins.
- **How it is checked.** `BtcLib.parseInputs` lists the outpoints of the proven transaction. For input `i`, the
  bridge finds the entry of `prevTxs` whose `sha256d` equals the outpoint's txid (`PrevTxMissing(i)` if none),
  parses that transaction with the same strict parser as deposits, and checks the spent output exists and pays a
  reserve script (`InputNotReserve(i)` otherwise). The previous transactions need no header or Merkle proof: the
  proven transaction is itself confirmed (`minConf`), so every outpoint it spends existed on Bitcoin, and the
  txid binds the supplied bytes to that transaction.
- **Format.** Each distinct previous transaction once, in any order; unused entries are ignored. At most
  `MAX_PREV_TXS = 64` (`BadPrevTxCount` for 0 or more). A payout that spends more than 64 distinct funding
  transactions must be split, or the reserve consolidated first (a consolidation spends reserve outputs to a
  declared reserve script and needs no proof). The custody checker refuses such PSBTs up front.
- **Cost.** About 21k more execution gas for a payout spending two reserve outputs of one previous transaction
  (`docs/measurements/btc.json`, `provePayout_1`), plus the previous transaction's calldata.
- **Services.** btc-watcher plans a payout only if every input's previous output is a reserve script, fetches
  each distinct previous transaction from both Bitcoin sources and stores it only if both return the same
  stripped bytes hashing to the txid (`btc_payouts.prev_txs`). The relayer re-checks the same rule locally
  (`spentScripts` in `apps/relayer/src/proofs.ts`, `nonReserveScripts` in `apps/relayer/src/jobs.ts`, against the
  indexer's `deposit_addresses` and `reserve_scripts`) before it spends gas.
- Tests: `test_payout_funded_only_by_deposit_outputs`, `test_payout_funded_only_by_declared_reserve_script`,
  `test_payout_inputs_from_two_prev_txs_any_order`, `test_revert_payout_not_funded_by_reserve`,
  `test_revert_payout_prev_tx_evidence`, `test_revert_payout_prev_output_missing`,
  `test_revert_refund_not_funded_by_reserve`, and invariant B7 (no payout funded from outside the reserve is ever
  accepted) in `SableBridge.invariants.t.sol`.

## Pause

Guardians (1-of-n) can pause for `pauseExpirySec`; they cannot extend an active pause (`AlreadyPaused`). Only
the governor can unpause, renew a pause, change guardians or change parameters. A pause blocks minting
(deposits are still recorded and queued) and new withdrawal requests; payout and refund proofs keep working and
token transfers are unaffected.

## Header relay

- Initialised from a checkpoint at a height divisible by 2016 in both modes, with its chainwork and (mainnet)
  exactly 10 prior timestamps for the median-time-past rule.
- Mainnet: exact expected nBits per Core (retarget at boundaries, otherwise unchanged), PoW <= target <=
  2^224 - 1. `SIGNET_MODE` skips only the nBits schedule: PoW is still checked against each header's own nBits
  with limit 2^255 - 1. `BtcHeaderRelayMainnet` hard-codes `SIGNET_MODE = false`.
- Fork choice by total chainwork; on equal work the first-seen tip stays. A reorg rewrites the height index
  down to the fork point; its gas grows with reorg depth (bounded by the work an attacker would need).
- No "timestamp too far in the future" rule (the relay has no trusted clock for Bitcoin time); MTP is enforced.
