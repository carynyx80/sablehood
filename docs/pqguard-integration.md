# PqGuard integration (for SablePerps margin quantum mode)

`packages/contracts/src/core/PqGuard.sol` holds the root / one-time-leaf / exit logic of Appendix Q7.2–Q7.3,
including the drain-hole fix. `SableVault` inherits it, and its Appendix Q suite and KATs pass unchanged.
`SablePerps` should inherit it for margin quantum mode (section 4.2) without copying any of that logic.

## What PqGuard provides

**Constructor**

```solidity
constructor(IWotsVerifier verifier_, bytes32 withdrawTag_, bytes32 rotateTag_, bytes32 cancelTag_)
```

The three tags are stored as private immutables. They are used for the digests below together with
`block.chainid` and `address(this)`. A zero verifier reverts with `ZeroAddress()`.

**Constants (public)**

- `LEAVES = 1024`
- `EXIT_DELAY = 14 days`
- `EXIT_WINDOW = 7 days`

**Immutable (public)**

- `verifier`: the only external call PqGuard makes is `verifier.verify(...)`.

**Storage (public getters)**

- `rootOf(account)`
- `rootOwner(root)`
- `rootRetired(root)`
- `closed(account)`
- `pendingExit(account)`, which returns `(to, nonce, unlockAt, expiresAt)`
- `exitNonce(account)`

The used-leaf bitmap is `_used` (internal).

**Public views**

- `isUsed(root, leaf)`
- `usedBitmap(root, word)` (0 for word ≥ 4)
- `usedCount(root)`
- `exitState(account)`, which returns `(uint8 state, Exit e)`: 0 NONE, 1 LOCKED, 2 OPEN, 3 EXPIRED.

**Events**

- `RootSet`
- `RootRotated`
- `RootRetired`
- `KeyUsed(root, leaf, action)`: action 1 withdraw, 2 rotate-old, 3 rotate-new, 4 cancel
- `ExitRequested`
- `ExitCancelled`
- `ExitExecuted`

**Errors**

- `ZeroRoot`
- `RootAlreadySet`
- `RootUnavailable`
- `NoRoot`
- `AccountClosed`
- `LeafOutOfRange`
- `KeyAlreadyUsed`
- `BadSignature`
- `ZeroAddress`
- `NoPendingExit`
- `ExitLocked`
- `ExitExpired`

### Internal functions (the API an inheritor wires up)

| Function | Checks, in order | Effects |
|---|---|---|
| `_setRoot(account, r)` | r ≠ 0 (`ZeroRoot`); !closed (`AccountClosed`); rootOf == 0 (`RootAlreadySet`); root never registered and not retired (`RootUnavailable`) | rootOf, rootOwner; `RootSet` |
| `_rotateRoot(account, newRoot, oldLeaf, oldSig, newLeaf, newSig)` | rootOf ≠ 0 (`NoRoot`); newRoot ≠ 0; newRoot fresh; both trees sign `_rotateDigest` (`_consume` actions 2 and 3) | retire the old root; set the new root; cancel a pending exit (`ExitCancelled(nonce, oldLeaf, true)`); `RootRotated`, `RootRetired` |
| `_requestExit(account, to)` → nonce | to ≠ 0; rootOf ≠ 0; !closed | new nonce; `{to, nonce, now+14d, now+21d}` replaces any previous request; `ExitRequested` |
| `_cancelExit(account, nonce, leaf, sig)` → wasPending | rootOf ≠ 0; `_consume(root, leaf, _cancelDigest(...), sig, 4)` | delete the pending exit iff the nonce matches; `ExitCancelled` (the leaf is burned either way) |
| `_executeExit(account)` → Exit | pending (`NoPendingExit`); now ≥ unlockAt (`ExitLocked`); now < expiresAt (`ExitExpired`); then the **`_beforeExitExecute` hook** | delete the pending exit; `closed = true`; retire the root (`RootRetired`); rootOf = 0; the **`_payOutExit` hook**; `ExitExecuted` |
| `_consume(root, leaf, d, sig, action)` | leaf < 1024 (`LeafOutOfRange`); bit unset (`KeyAlreadyUsed`); set the bit; `verifier.verify` (`BadSignature`, and the revert undoes the bit) | `KeyUsed` |
| `_withdrawDigest(account, root, token, to, amount, leaf)` / `_rotateDigest(account, old, new)` / `_cancelDigest(account, root, nonce)` | none | `keccak256(abi.encode(TAG, block.chainid, address(this), ...))`, the same layout as Q6 / section 4.4 |
| `_requireRoot(account)` → root, `_requireFreshRoot(r)` | helpers | none |

### Hooks

```solidity
function _beforeExitExecute(address account, Exit memory e) internal virtual {}   // default: nothing
function _payOutExit(address account, address to) internal virtual;               // must implement
```

- `_beforeExitExecute` runs after the three time checks and before any state change.
  If it reverts, the exit stays pending and can be executed later, inside the window.
- `_payOutExit` runs after the account is closed and its root is retired, and before `ExitExecuted`.
  It should not revert because of one bad asset, so that the exit cannot be blocked.
  `SableVault` makes a best-effort transfer of each token and emits `ExitTransfer(ok)`. A failed token stays
  claimable through `claimClosed`.

## How SablePerps should inherit it

```solidity
contract SablePerps is PqGuard, ReentrancyGuard /*, ... */ {
    bytes32 public constant MARGIN_WITHDRAW_TAG = keccak256("sablehold/v1/margin-withdraw");
    bytes32 public constant MARGIN_ROTATE_TAG   = keccak256("sablehold/v1/margin-rotate");
    bytes32 public constant MARGIN_CANCEL_TAG   = keccak256("sablehold/v1/margin-cancel");

    constructor(IWotsVerifier verifier_, /* ... */)
        PqGuard(verifier_, MARGIN_WITHDRAW_TAG, MARGIN_ROTATE_TAG, MARGIN_CANCEL_TAG) { /* ... */ }
```

Pass the **immutable `WotsVerifier`** (the same contract the vault uses is fine), never the router.
Seeds bind `ctx = chainId ‖ address(this) ‖ epoch`, so one mnemonic yields an unrelated tree for the vault and for
the perps contract.

### External functions to expose

All of these are `nonReentrant`. The account is always `msg.sender`, except in `cancelMarginExit`.

| External | Body |
|---|---|
| `setRoot(bytes32 r)` | `_setRoot(msg.sender, r)`. This turns quantum mode on. There is no function to turn it off. |
| `rotateRoot(newRoot, oldLeaf, oldSig, newLeaf, newSig)` | `_rotateRoot(msg.sender, ...)` |
| `withdrawCollateral(token, to, amount, leaf, sig)` | If `rootOf[msg.sender] != 0` (quantum mode): run the perps checks (to ≠ 0, amount > 0, free collateral ≥ amount), then `_consume(root, leaf, _withdrawDigest(msg.sender, root, token, to, amount, leaf), sig, 1)`, then debit and transfer. Without quantum mode: the ordinary wallet-only path (leaf / sig ignored, or a separate function). |
| `requestMarginExit(address to)` | `_requestExit(msg.sender, to)` |
| `cancelMarginExit(address account, uint64 nonce, uint32 leaf, bytes sig)` | `_cancelExit(account, nonce, leaf, sig)`. **Anyone** may call this; the signature is the authorisation. |
| `executeMarginExit()` | `_executeExit(msg.sender)` |
| views `marginWithdrawDigest(account, token, to, amount, leaf)` | `_withdrawDigest(account, rootOf[account], ...)`, over the current root as in the vault |
| views `marginRotateDigest(account, oldRoot, newRoot)` | `_rotateDigest(...)` |
| views `marginCancelDigest(account, nonce)` | `_cancelDigest(account, rootOf[account], nonce)`, over the current root as in the vault |

`isUsed`, `usedBitmap`, `usedCount`, `exitState`, `rootOf`, `rootOwner`, `rootRetired`, `closed`, `pendingExit`
and `exitNonce` are already public through PqGuard.

### Margin-exit "no open positions" rule (section 4.2)

Override the hook:

```solidity
error OpenPositions(uint256 count);

function _beforeExitExecute(address account, Exit memory) internal view override {
    uint256 n = _openPositionCount(account);      // perps' own bookkeeping
    if (n != 0) revert OpenPositions(n);
}
```

Closing positions needs only the wallet, because closing cannot move funds out.
The hook only blocks execution of the exit; requesting an exit with open positions is allowed.
`test/core/utils/TestMarginGuard.sol` is a test-only inheritor with exactly this hook and the margin tags.
`test/core/DigestKat.t.sol` checks it against the `marginWithdraw`, `marginRotate` and `marginCancel` rows of
`kat/digests.json` at `0x…d1`, and checks the hook's ordering: `ExitLocked` first, then `OpenPositions`, then
execution once the count is 0.

### `_payOutExit` for margin accounts

Move the account's free collateral (all of it, since no positions are open) to `to`. If one token fails, keep its
balance claimable, with a `claimClosed` equivalent gated on `closed[msg.sender]`, rather than reverting the exit.

### Rules to keep (the drain-hole fix)

- Never write `rootOf`, `rootOwner`, `rootRetired`, `closed` or `_used` outside PqGuard's internal functions.
- In quantum mode, collateral must leave only through `withdrawCollateral` (wallet + WOTS+) or the 14-day exit.
  Do not add any other wallet-only path out, including "move to vault".
- A closed account can never set a root again (`_setRoot` checks `closed`), so a wallet-only attacker who gets
  one exit through cannot register their own tree.
- Every function that reaches `_consume` or `_payOutExit` must be `nonReentrant`.

### Storage layout note

PqGuard's state variables come first in the inheritor's layout (C3 order). Neither the vault nor perps is
upgradeable, so this only matters to tools that read storage slots directly. The vault's digest KAT test, for
example, writes `rootOf` through `stdstore`.
