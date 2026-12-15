# Deploying to Robinhood Chain

The contracts are deployed by a GitHub Actions workflow (`.github/workflows/deploy.yml`). You click "Run
workflow" in the repository's Actions tab; nothing runs on your computer. Every run:

1. checks that the RPC answers `eth_chainId` with the expected chain id (4663 mainnet, 46630 testnet) and
   refuses otherwise;
2. checks that the chain executes the opcodes the build uses (PUSH0, TLOAD, MCOPY: the `evm_version = cancun`
   question, V3) with an `eth_call`;
3. checks the deployer's balance;
4. simulates the stage with `forge script` **without** broadcasting, and checks the balance covers the simulated
   gas at the current gas price (plus the margin in the env file);
5. only then broadcasts, one transaction at a time (`--slow`);
6. merges what was deployed into `deployments/<chainId>.json`, fills in each contract's deploy transaction and
   block from the receipts, compares the on-chain code with the build (`docs/build-hashes/<chainId>.json`);
7. reads the admin wiring back from the chain with `cast` (owners, admins, governors, allowlist, fee recipient);
8. uploads the record and forge's broadcast logs as a run artifact, and commits the record to a new branch
   `deploy/<network>-<run id>`.

## Who holds what after the deploy

| Role | Holder | Can do |
|---|---|---|
| Fee recipient | **`0x54d6A3C2cED47946CD7659C9adc28E6239370d16`** (company) | Receives the protocol fee share from FeeCollector. Nothing else: the scripts refuse it as governor, multisig, multisig owner, vault owner, router admin or deployer, and the wiring check fails if it holds any role. Only the governor can change it (`FeeCollector.setRecipient`). |
| SableMultisig | 2+ owner keys you choose, threshold you choose (≥ 2 on mainnet) | Proposes governor actions; cancels any proposal; is the vault owner. |
| SableGovernor | multisig proposes → guardian WOTS+ signs → 48 h timelock ([DEFAULT]; bridge unpause 24 h) | The only admin of the router, bridge, reserves, registry, risk config, oracle and fee collector, limited to the fixed allowlist below. |
| Guardian | a WOTS+ tree held by a different person on a different device | Co-signs (queues) or cancels proposals. Only its **public root** is ever entered anywhere. |
| SableVault owner | SableMultisig | Exactly one thing: `sweepSurplus(token, to)`, moving tokens the vault holds beyond what it owes accounts (tokens sent to it by mistake). It cannot touch balances, roots or delays. The owner is immutable and cannot be zero, so "ownerless" is not possible; the multisig is the least-powerful choice that can still return mis-sent tokens. The governor refuses the vault as a target. |
| SableVerifierRouter admin | SableGovernor | `setVerifier`, `transferAdmin` through a full proposal. Nothing that holds value reads the router. |
| Deployer | a fresh hot key in GitHub secrets | Nothing after the deploy. It holds only gas money. |

The governor's allowlist is fixed when it is deployed and can never be extended:
SableVerifierRouter `setVerifier`, `transferAdmin`; DepositRegistry `setOperator`; ReserveLedger
`addReserveScript`, `setAttester`, `setMaxAttestationAge`; SableBridge `setParams`, `setPauseGuardian`,
`renewPause`, `unpause` (24 h class); SableRiskConfig `addMarket`, `setMarketParams`, `setOracleConfig`,
`setCloseOnly`, `setGlobalParam`; SableOracle `setCalendar`, `setHoliday`, `clearCircuitBreaker`,
`confirmCorporateAction`; FeeCollector `setRecipient`; SableGovernor `setDelays`. Nothing touching the vault,
token balances or minting.

The token-side contracts ($SABLE, SableStaking, SableBuyback, SableRebates, SableFeeRouter) are not part of this
pipeline and are not on the allowlist. Fees go straight to the company address.

## How the stages fit together (read this once)

Every governed contract stores its governor as an immutable, and the governor's allowlist is fixed at its own
deployment. So the governor is deployed **first**, with an allowlist of the addresses the later contracts
**will** have. Those addresses follow from the deployer address and its nonce:

| Deployer nonce | Contract | Step |
|---|---|---|
| n, n+1, n+2 | SableMultisig, WotsVerifier, SableGovernor | `governance` |
| n+3 … n+6 | EcdsaVerifier, SableVerifierRouter, SableVault, SableKeys | `stage1` |
| n+7 … n+11 | BtcHeaderRelay, DepositRegistry, ReserveLedger, SableSats, SableBridge | `stage2` |
| n+12 … n+19 | SableRiskConfig, SableOracle, SablePool, FeeCollector, SablePerpsCalc, SablePerps, (pool wiring tx), SablePerpsViews | `stage3` |

**Rule: until stage 3 is deployed, the deployer key must not send any other transaction — not even a transfer
of its own ETH.** If it does, every later stage refuses to broadcast (the simulation fails with
`OffPlanNonce`; nothing is sent), and governance has to be deployed again from a new deployer. Each stage also
checks every address it created against the plan.

The order is governance → stage 1 → stage 2 → stage 3. Stage 3 cannot come before stage 2: the pool, perps and
fee collector take the SableSats token address, which stage 2 creates.

If the deployer key leaked, the worst an attacker can do is spend its gas money or use up a planned nonce, which
makes the remaining stages refuse. They cannot gain any admin role: all of them were fixed at the governance step.

## One-time setup (owner)

### 1. GitHub environments

Repository → Settings → Environments → create **`testnet`** and **`mainnet`**.

- `mainnet`: add yourself under **Required reviewers** (every mainnet run then waits for your approval), and
  under **Deployment branches** allow `main` and `deploy/mainnet-*`.
- `testnet`: no reviewers needed.

Secrets and variables below go into **each environment** (not the repository level), so testnet and mainnet
never share a deployer key or a guardian tree.

### 2. A fresh deployer wallet (one per network)

Create a brand-new account in a wallet app you trust (any EVM wallet: "add account" → "create new"), used for
nothing else. Export its private key once and paste it as the environment secret **`DEPLOYER_PRIVATE_KEY`**.
Do not make it a multisig owner (refused on mainnet).

Fund it with ETH **on Robinhood Chain** (the chain's gas token) through the official bridge. How much: run
testnet first; each step's job summary shows the simulated gas, the gas price and the wei needed, so the
mainnet amount comes from that measurement rather than a guess. The run stops before sending anything if the
balance is short.

Optional secret **`RPC_URL`**: a keyed RPC URL (for example an Alchemy Robinhood Chain URL). Without it the
public RPC from `deploy/robinhood-<network>.env` is used.

### 3. Multisig owners

Environment variables:

- **`MULTISIG_OWNERS`**: comma-separated owner addresses (hardware wallets, different people), e.g.
  `0xA…,0xB…,0xC…`. Order does not matter.
- **`MULTISIG_THRESHOLD`**: how many must sign, e.g. `2`. At least 2 on mainnet.

The company fee address must not be one of them (refused).

### 4. The guardian tree (offline, on a separate device, by a different person)

The guardian mnemonic is generated and kept offline. It never goes into GitHub, Vercel, Railway, this repository
or any env.

1. First learn the governor's planned address: run the workflow once with **steps = governance** before
   `GUARDIAN_ROOT` is set. It stops before deploying ("inputs missing: GUARDIAN_ROOT") and its job summary shows
   "planned if governance is deployed now: … SableGovernor `0x…`".
2. On the guardian's device, open the app's **/offline** page (it makes no network requests; disconnect the
   network once it has loaded), or use `packages/wots` on an offline machine. Generate a new phrase and write it
   down on paper. Enter chain id **4663** (mainnet; **46630** for testnet), contract = the planned
   **SableGovernor** address, epoch **0**, and build the tree.
3. Copy only the **root** (32 bytes, `0x…`). Store it as the environment variable **`GUARDIAN_ROOT`**.
   Write down the chain id, contract address and epoch next to the phrase: with the phrase they rebuild the
   tree. Use a different phrase for testnet and mainnet.

### 5. Run testnet first

Actions → **deploy** → **Run workflow**: branch `main`, network `testnet`, steps `governance` (or `all`).

- `all` deploys every stage not yet recorded, in order, and stops (successfully) at the first stage whose
  inputs are missing: today that is stage 2, so `all` deploys governance and stage 1.
- The run commits the record to a new branch `deploy/testnet-<run id>`. **Run the next step from that branch**
  (choose it in the "Use workflow from" menu), or merge it into `main` first: the workflow learns what is
  already deployed from the files in the branch it runs on.
- Check the job summary: chain id, opcode probe, balances, what was deployed, and the wiring check.

### 6. Mainnet

Same as testnet with network `mainnet` and **confirm** = `mainnet` (any other value is refused before the
approval prompt). Approve the run when GitHub asks. Then open a pull request from `deploy/mainnet-<run id>` into
`main` and merge it.

## Stage 2 (bridge): gated, needs these first

The stage refuses until every one of these environment variables is set:

| Variable | What | Source |
|---|---|---|
| `CUSTODY_XPUBS` | the three custodians' **public** extended keys, comma-separated (`xpub…` for Bitcoin mainnet, `tpub…` for test networks) | exported from the three hardware signers. An extended private key is refused. Custodian private keys never go anywhere near GitHub, Railway, Vercel or this repository. |
| `BTC_CHECKPOINT_HEADER`, `BTC_CHECKPOINT_HEIGHT`, `BTC_CHECKPOINT_CHAINWORK`, `BTC_PRIOR_TIMESTAMPS` | a Bitcoin block header at a retarget boundary (height a multiple of 2016) at least 100 blocks deep, its chainwork, and the timestamps of the 10 blocks before it | read from **two independent** Bitcoin sources (V22) and recorded in `docs/verification-log.md` |
| `BRIDGE_OPERATOR` | the btc-watcher's operator address (registers deposit scripts; cannot move BTC) | the address of `OPERATOR_PRIVATE_KEY` on Railway |
| `RESERVES_ATTESTER` | the reserves job's address | the address of `RESERVES_ATTESTER_KEY` on Railway |
| `PAUSE_GUARDIANS` | 1-of-n pause keys, comma-separated | your choice; none of them may be the governor, multisig or deployer |
| `BTC_NETWORK` (testnet only) | `signet` or `mainnet` | mainnet is fixed to `mainnet` in `deploy/robinhood-mainnet.env` |

Caps and limits come from `deploy/robinhood-<network>.env` ([DEFAULT] values of `packages/config/src/risk.ts`:
0.1 BTC per deposit, 2 BTC per 24 h, 10 BTC total). Reserve (change) scripts are declared later through a
governor proposal (`ReserveLedger.addReserveScript`).

## Stage 3 (perps): gated

Stage 3 refuses until stage 2 is deployed and these lines in `deploy/robinhood-<network>.env` are filled in
(with the evidence in `docs/verification-log.md`):

- `SEQUENCER_FEED` — the L2 sequencer uptime feed on Robinhood Chain (**[VERIFY V16]**, not verified);
- `MIN_EXECUTION_FEE` — keeper execution fee in sats, from gas measured on the chain (**[VERIFY V26]**).

Markets are **not** listed at deploy (`MARKET_COUNT=0`): no price feed is verified (V6, V13–V17). A market is
added later by a governor proposal (`SableRiskConfig.addMarket`) once its feeds are verified.

## What stays unverified

From `docs/verification-log.md`, none of these is used as a fact:

- **V1** RPC URLs and explorers: spec values, `verified: false`. The deploy itself checks `eth_chainId` before
  anything; the result is in the job summary.
- **V3** EVM version: checked at deploy by the opcode probe (job summary).
- **V11** Safe availability: not checked; the deploy uses `SableMultisig` (owner decision).
- **V13–V17** BTC/USD feed, stock feeds, market hours, sequencer feed, second source: stage 3 blocked on V16;
  markets off.
- **V22–V24** Bitcoin sources, signet, custody tooling: stage 2 blocked on the checkpoint and xpubs.
- **V26** keeper economics: stage 3 blocked on `MIN_EXECUTION_FEE`.
- Spec section 20 asks for a hardware-wallet/keystore deployer on mainnet; this pipeline uses a fresh hot key
  in GitHub secrets instead (owner decision: no local runs). It holds no role after the deploy (see above).

## After a deploy

1. **Merge** the `deploy/<network>-<run id>` branch into `main` (pull request). `deployments/<chainId>.json` is
   the file everything reads:
   - the web app bundles it at build time (`apps/web/scripts/bundle-deployments.mjs`, run by `prebuild`);
     contract addresses never come from env;
   - the backend services read it from `DEPLOYMENTS_JSON` (a path or the file's JSON inline) or from the
     repository's `deployments/` directory.
2. **Vercel** (Production for mainnet, Preview for testnet), then redeploy:
   `NEXT_PUBLIC_CHAIN_ID` (`4663` or `46630`), `NEXT_PUBLIC_STAGE` (`1` until stage 2 and its Definition of Done
   are complete), `NEXT_PUBLIC_RPC_PRIMARY`, `NEXT_PUBLIC_RPC_SECONDARY`, `NEXT_PUBLIC_SITE_URL`,
   `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, `NEXT_PUBLIC_BTC_NETWORK`,
   `NEXT_PUBLIC_BTC_EXPLORERS`, `NEXT_PUBLIC_ETH_MAINNET_RPC`.
3. **Railway**: `CHAIN_ID`, `DEPLOYMENTS_JSON`, `START_BLOCK` (the lowest `block` in the deployments file).
4. The deployer key is free once stage 3 is deployed; until then, leave it untouched.

## Local rehearsal

`scripts/deploy/rehearse-anvil.sh` runs the same `scripts/deploy/deploy.sh` against a local anvil with chain id
46630 (development keys, test xpubs, a test sequencer feed) and writes to `deployments/.rehearsal/` only. It
checks the refusals (wrong chain id, stage before governance, a stage twice) and the full governance → stage 3
run with the wiring check.
