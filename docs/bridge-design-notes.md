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
  `(txid, vout)` can be used once across payouts and refunds.
- Overdue tracking uses a cursor over the oldest possibly-pending id. `anyOverdue()` scans at most 256 ids and
  answers `true` (conservative: minting queues) if more than 256 paid withdrawals sit ahead of the cursor until
  `syncWithdrawalCursor` is called. `provePayout` advances the cursor automatically.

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
