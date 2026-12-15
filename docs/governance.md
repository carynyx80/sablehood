# Governance: who can change what

SableGovernor needs two unrelated signatures and time for every change:
1. **Multisig** (ECDSA threshold; a Safe if V11 confirms it exists on Robinhood Chain, else `SableMultisig`)
   proposes `(target, callData)`. The ETA is fixed at that moment: now + timelock.
2. **Guardian** (a WOTS+ one-time-signature tree held by a different person, on a different device) signs
   `govDigest`, which commits to the chain, the governor, the proposal id, the target, the calldata hash and the
   ETA. Each guardian key (leaf) works once; 1,024 per tree.
3. **Time**: execution only at or after the ETA. [DEFAULT] 48 h (bounded 24 h–30 d); bridge unpause [DEFAULT]
   24 h (bounded 1 h–30 d).

Either the multisig or the guardian can cancel any pending or queued proposal at any time.

## The table (matches the trust model, section 1.4)
| Part | Who can change it | What they can change | What nobody can change |
|---|---|---|---|
| Vault (SableVault) | Nobody | Nothing: it has no admin and is refused as a governor target | Balances, roots, delays |
| Risk parameters (SableRiskConfig) | Governor | Bounded values only, inside on-chain min/max | The bounds themselves |
| Oracle (SableOracle) | Governor | Adapter and market calendar | — |
| Bridge (SableBridge) | Governor | Caps, limits, minConf, unpause (24 h class) | User balances; minting outside proven deposits |
| Reserves (ReserveLedger) | Governor | Reserve scripts | — |
| Fee recipient (FeeCollector) | Governor | Recipient | — |
| Markets | Governor | Add a market, set close-only | Open positions or collateral |
| Fee split (SableFeeRouter) | Governor | Staking share, 0–10,000 bps | — |
| Buyback (SableBuyback) | Governor | Route, TWAP source, slippage (10–1,000 bps), max per call | The hourly limit; burning of what is bought |
| Rebates (SableRebates) | Governor sets the poster; the poster posts one root per epoch | Who posts | Posted roots, claimed status |
| $SABLE (SableToken) | Nobody | Nothing: no owner, no mint, no tax, no blacklist, no trading switch | Supply (only holders can burn their own) |
| Governor timelocks | Governor (a proposal to itself) | Delays within bounds | The allowlist; the multisig address |
| Guardian | Governor, with old AND new guardian trees signing | Guardian root (old root retired forever) | — |

The allowlist of `(target, selector)` pairs is fixed when the governor is deployed. Anything not on it —
including anything touching SableVault, token balances or minting — cannot be proposed or executed.
The governor can never move user balances.

## Deployment wiring
How these roles are assigned on Robinhood Chain (multisig owners, guardian root, the vault owner = the multisig,
the router admin = the governor, the company fee recipient that holds no role) and the exact allowlist: see
[deploy.md](deploy.md).
