# Phase: governance + token side (wave 1, `wave1/gov-token`)

## Built
| File | What |
|---|---|
| `packages/contracts/src/gov/SableGovernor.sol` | Multisig proposes → guardian WOTS+ one-time signature queues → timelock → anyone executes. Allowlist fixed at deploy. Guardian cancel and guardian rotation (old + new tree). |
| `packages/contracts/src/gov/SableMultisig.sol` | M-of-N EIP-712 ECDSA multisig, fallback if a Safe is not available on the chain (V11). |
| `packages/contracts/src/token/SableToken.sol` | $SABLE: fixed supply minted once, `burn`/`burnFrom`, nothing else. |
| `packages/contracts/src/token/SableFeeRouter.sol` | `distribute()` splits held sats between staking and buyback (governor-settable bps). |
| `packages/contracts/src/token/SableStaking.sol` | Stake $SABLE, earn sats (reward-per-token accumulator), 7-day unstake cooldown. |
| `packages/contracts/src/token/SableBuyback.sol` | sats → $SABLE through a governor-set `ISwapRoute`, `minOut` from an `ITwapSource`, burns the output. |
| `packages/contracts/src/token/SableRebates.sol` | Per-epoch Merkle distributor for sats fee rebates. |
| `packages/contracts/src/token/interfaces/{ISwapRoute,ITwapSource,IRewardNotifiable}.sol` | Adapter interfaces (no DEX addresses are hard-coded anywhere). |

Core contracts never reference anything in `src/token` or `src/gov`.

## Commands and results
```
export PATH=/root/.foundry/bin:$PATH
cd packages/contracts
forge build --offline
forge test --offline --match-path 'test/gov/*'     # 55 passed, 0 failed, 1 skipped (KAT; kat/digests.json absent)
forge test --offline --match-path 'test/token/*'   # 49 passed, 0 failed
forge test --offline                               # 104 passed, 0 failed, 1 skipped (fuzz runs = 10,000 per foundry.toml)
```
Per suite: SableGovernor 36, SableMultisig 19, GovernorWotsKat 0 + 1 skipped, SableToken 6, SableFeeRouter 7,
SableStaking 13, SableBuyback 12, SableRebates 11.

The governor tests use `test/gov/utils/WotsVerifierStub.sol` (test-only), which accepts exactly the
(digest, root, leaf) triples pre-registered by the test. Leaf range, leaf reuse, digest binding (eta / target /
calldata / proposal id / chain id / governor address), timelock boundaries (`eta − 1` reverts, `eta` executes),
allowlist enforcement, cancel paths and rotation are tested against the governor itself. A full run with the
real `WotsVerifier` is pending that contract.

Deployed bytecode of all seven contracts has no DELEGATECALL (0xf4) or SELFDESTRUCT (0xff) opcode (checked
with a PUSH-aware scan of `forge inspect <C> deployedBytecode`). Governor runtime size: 12,932 bytes.

## Design choices
### ETA (the guardian digest commits to it)
`propose` fixes `eta = block.timestamp + delay(target, selector)` and stores it. The guardian signs `govDigest`
over that stored value. `queue` is accepted only while `block.timestamp < eta` (`ApprovalWindowClosed`
otherwise; propose again). So the timelock runs from the moment the full calldata became public, and nothing
executes before `eta`. There is no execution expiry: a queued proposal stays executable until it is executed or
cancelled (the multisig or the guardian can cancel at any time).

### Delays
Two classes per allowlist entry: `CLASS_STANDARD` (0) uses `standardDelay`, bounded [24 h, 30 d], [DEFAULT] 48 h;
`CLASS_BRIDGE_UNPAUSE` (1) uses `bridgeUnpauseDelay`, bounded [1 h, 30 d], [DEFAULT] 24 h (bounds from
`packages/config/src/risk.ts` `governor`). Both are constructor arguments. They can be changed later only by a
full proposal targeting the governor's own `setDelays` (auto-added to the allowlist, standard class).

### Allowlist
Constructor array of `(target, selector, delayClass)`; no function adds or removes entries. Zero targets,
duplicates, the governor itself and the `vault` constructor argument are refused. `execute` re-checks the
allowlist and refuses targets without code. Token-side setters (`SableFeeRouter.setStakingBps`,
`SableBuyback.set*`, `SableRebates.setRebatePoster`) are governor-only, so they must be in the allowlist at
deploy if they are to be changeable.

### Digests (Q4 encoding: `abi.encode`, 32-byte words)
```
GOV_TAG        = keccak256("sablehold/v1/governor")          // spec 4.4
GOV_ROTATE_TAG = keccak256("sablehold/v1/governor-rotate")   // ADDITION
GOV_CANCEL_TAG = keccak256("sablehold/v1/governor-cancel")   // ADDITION

govDigest       = keccak256(abi.encode(GOV_TAG, block.chainid, address(governor), proposalId, target, keccak256(callData), uint256(eta)))
govRotateDigest = keccak256(abi.encode(GOV_ROTATE_TAG, block.chainid, address(governor), proposalId, oldRoot, newRoot, uint256(eta)))
govCancelDigest = keccak256(abi.encode(GOV_CANCEL_TAG, block.chainid, address(governor), proposalId, guardianRoot))
```
Public views: `govDigest(id)`, `govRotateDigest(id)`, `govCancelDigest(id)` and the input-taking
`computeGovDigest / computeGovRotateDigest / computeGovCancelDigest`.

### Guardian rotation
`proposeGuardianRotation(newRoot)` (multisig; eta = now + standardDelay) → `queueGuardianRotation(id, oldLeaf,
oldSig, newLeaf, newSig)` with both trees signing `govRotateDigest` (KeyUsed actions 2 and 3, Q rotate pattern)
→ `executeGuardianRotation(id)` after eta. The old root is retired forever; a rotation approved by a root that is
no longer current reverts `StaleRotation`. Proposal ids are shared between call proposals and rotations.

### Leaves
1,024-bit used-leaf bitmap per root (`isUsed`, `usedBitmap`, `usedCount`), same `_consume` order as the vault:
range check, used check, set bit, verify (a failed verify reverts and un-sets the bit). Actions: 1 queue,
2 rotate-old, 3 rotate-new, 4 cancel.

### Multisig
Typed data `Execute(address target,uint256 value,bytes data,uint256 nonce,uint256 deadline)`, domain
`("SableMultisig", "1", chainId, address)`. Exactly `threshold` 65-byte signatures, signers strictly ascending,
OpenZeppelin `ECDSA.tryRecover` (rejects high-s and bad v). A failed call reverts the whole execution (nonce not
consumed). Owners change only via a self-call to `changeOwners`.

### Token side
- Staking: `PRECISION = 1e36` (sats have 0 decimals, $SABLE 18). Rewards are the sats balance above
  `rewardReserve`; while nothing is staked they wait and go to whoever is staked at the next notification.
  Rounding is always down; rounding dust stays in the contract. Unstake: one pending slot per account; a new
  request adds to it and restarts the 7-day cooldown.
- Buyback: `MIN_INTERVAL = 1 hours`; slippage bounds [10, 1,000] bps ([DEFAULT] 200, risk.ts
  `token.buybackMaxSlippageBps`). Skip reasons emitted in `BuybackSkipped`: 1 no route, 2 no TWAP source,
  3 no balance (a skip does not start the hourly clock). The route must pull exactly `amountIn`; the burned amount
  is the measured $SABLE balance increase and must be ≥ `minOut`.
- Fee router: bounds [0, 10,000] bps ([DEFAULT] 5,000, risk.ts `token.feeRouterSplitStakingBps`).
- Rebates: leaf = `keccak256(bytes.concat(keccak256(abi.encode(uint256 epoch, address account, uint256 amount))))`
  (OpenZeppelin StandardMerkleTree, types `["uint256","address","uint256"]`, sorted-pair nodes). Epochs strictly
  sequential from 1; roots never overwritten; `claimed ≤ total` per epoch.

## KAT expected from the WOTS agent
`test/gov/GovernorWotsKat.t.sol` reads `kat/digests.json` and checks a `governor` entry if present (skips
otherwise). Shape: one object or an array of objects
`{ "chainId", "governor", "proposalId", "target", "callData", "eta", "digest" }` (integers as JSON numbers or
strings; bytes lowercase 0x-hex). The test checks the spec formula and the deployed contract's
`computeGovDigest` at the KAT address on the KAT chain id.

## Deferred / open
- Real WOTS+ end-to-end governor test: needs `WotsVerifier` (other workstream).
- V11 (Safe on Robinhood Chain) not verified here; `SableMultisig` is the fallback.
- Deploy-time allowlist contents depend on the core/bridge/perps selectors (other workstreams).
- Execution expiry for stale queued proposals is not implemented (no value specified; cancel covers it).
