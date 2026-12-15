# Verification log

Every [VERIFY] item from the build prompt (section 2.1) gets an entry here: command, output, date, verdict.
Verdicts: **verified**, **changed** (spec value was wrong; new value recorded), **deferred** (could not check; reason stated).
A deferred item is never used as if verified. Config entries that depend on it carry `verified: false`.

## Build environment (2026-12-14)

The initial build ran in a sandboxed container whose outbound network allows package registries and GitHub only.

```
$ curl -s -o /dev/null -w '%{http_code}' https://rpc.mainnet.chain.robinhood.com
000   # [agent-proxy] rpc.mainnet.chain.robinhood.com:443 — connect_rejected, HTTP 403 (host not allowed)
$ curl -s -o /dev/null -w '%{http_code}' https://docs.robinhood.com
000   # [agent-proxy] docs.robinhood.com:443 — connect_rejected, HTTP 403 (host not allowed)
```

Consequently every item that needs Robinhood Chain RPC, its docs, or a Bitcoin data API is **deferred** below.
Re-run each check from a machine with access before any testnet or mainnet deploy.

Toolchain recorded: forge 1.5.1 (b0a9dd9c), solc 0.8.26+commit.8a97fa7a (static binary from github.com/ethereum/solidity releases),
OpenZeppelin Contracts 5.1.0, forge-std 1.9.4, Node 22.23.5, pnpm 10.0.0, Python 3.13.

| # | Item | Verdict | Notes |
|---|---|---|---|
| V1 | Chain ids / RPCs / explorers | deferred | RPC + docs unreachable. Spec values kept in `packages/config/src/chains.ts` with `verified: false`. |
| V2 | WETH / USDG addresses | deferred | Spec mainnet addresses kept with `verified: false`; testnet unknown. Decimals not assumed (read on-chain). |
| V3 | EVM version | deferred | `evm_version = "cancun"` placeholder in foundry.toml; must be checked before deploy. |
| V4 | Blockscout verification | deferred | No deploy from this environment. |
| V5 | Stock Token list | deferred | Allowlist is **empty** until read from the official Token Contracts page. |
| V6 | Chainlink stock feeds | deferred | No feeds configured. |
| V7 | Stock Token transfer restrictions | deferred | Needs fork. |
| V8 | Public RPC limits | deferred | |
| V9 | Bitcoin data API | deferred | Bitcoin APIs not reachable. |
| V10 | Q-Day sources | deferred | |
| V11 | Safe availability | deferred | |
| V12 | PQ gas incl. L1 data | deferred | Local gas (L2 execution only) measured by tests into `docs/measurements.json`; L1 data component needs testnet. |
| V13 | BTC/USD feed | deferred | **Blocks stage 3**; sats pricing hidden in UI until verified. |
| V14–V20 | Stock feed semantics, market hours, sequencer feed, 2nd source, DEX liquidity, Uniswap addresses, contract holding | deferred | Spot desk shows "no verified liquidity" until V18/V19 pass; never fakes a quote. |
| V21 | sha256 precompile / header gas | deferred (partial) | Local execution gas measured by Foundry; chain-specific cost needs testnet. |
| V22–V24 | Bitcoin node, signet, custody tooling | deferred | |
| V25–V27 | L1 data gas, keeper economics, SLH-DSA gas | deferred | Twin vault NOT built (V27 unmeasured). |
| V28 | Legal review for stock derivatives | deferred | Owner (Carynyx) action. Stock markets stay off. |
| V29 | Corporate actions | deferred | |
| V30 | Name / ticker collisions | deferred | |

## Launchpad (Pons) items (2026-12-15, branch `wave4/launchpad`)

The launch page routes launches to Pons, a third-party launchpad on Robinhood Chain. From this build
environment `ponsfamily.com`, `docs.ponsfamily.com`, `docs.mobula.io`, the chain RPC and the explorer were all
refused by the network proxy (`getaddrinfo ENOTFOUND` / `connect_rejected 403`), and the repository that a
third-party archive names as Pons' contracts repo (`github.com/ponsdotdev/ponsfamily`) did not answer a clone
(`could not read Username`: private, renamed or removed). What could be read:

- `github.com/imDev2023/robinhood-chain-resources`, `launchpads/pons/` (third-party archive, captured 2026-09-02):
  Blockscout-verified sources and ABIs of the Pons v2 contracts, `contracts/ADDRESSES.md` (addresses read from the
  factory's own storage), and a Jina capture of `https://docs.ponsfamily.com/v2` (`pages/11-docs-v2.md`).
- The ABIs and the quote arithmetic used by the app come from that docs capture (Pons' own integration examples)
  and were cross-checked against the archived verified sources (`PonsV2LaunchFactory.sol`,
  `PonsV2BondingCurve.sol`, `PonsV2LaunchAndBuy.sol`, `PonsV2LaunchDeployer.sol`).

None of this is a first-hand read of the chain, so every item below is **deferred** and its config entry is
`verified: false`. The app shows "Launching is not available on this network yet" and calls nothing on Pons
until L1 and L2 are verified and a LaunchRegistry is deployed.

| # | Item | Verdict | Notes |
|---|---|---|---|
| L1 | Pons v2 factory `0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e` and launch-and-buy router `0xe33E9E479dF8802cb0866d5d05258bEc4cF62948` on 4663 | deferred | Source: archive `contracts/ADDRESSES.md`. Check: `cast code` non-empty for both; `cast call <factory> "launchForwarder()(address)"` = router; `cast call <router> "factory()(address)"` = factory; `cast call <factory> "launchFee()(uint256)"`, `"launchConfigCount()(uint256)"`, `"getLaunchConfig(uint256)((uint256,uint256,uint256,uint256,uint24,int24,bool))" 0` answer; Blockscout shows both verified as `PonsV2LaunchFactory` / `PonsV2LaunchAndBuy`. Then flip `verified` in `packages/config/src/pons.ts`. |
| L2 | Pons token page URL `https://www.ponsfamily.com/launchpad/<token>` | deferred | Source: archived ponsfamily.com sitemap. Open one listed token's page in a browser and confirm. |
| L3 | `LaunchedToken` struct layout and `launchedAt()` on the live curve | deferred | The registry ABI-decodes `getLaunchedToken`. `DeployLaunchRegistry` pre-flights the factory (code present, 15-word record that decodes with `exists = false`). After deploy, launch once on 4663 and register it; a successful `register` proves the layout. |
| L4 | Pons testnet (46630) deployment | deferred | Pons publishes no test-network addresses (its docs offer early access on request). `PONS[46630] = null`. |
| L5 | Pons v2 audit status | deferred | Pons' docs (capture of 2026-09-02) say three reviews are in progress and none has closed. The risk note says to treat Pons v2 as unaudited. Re-read the docs' Audits section before changing that sentence. |
| L6 | Launch fee, trade fee, graduation threshold, creator-tax cap | not in config | Third-party sources disagree on fees, so the app hard-codes none of them: `launchFee()`, `getLaunchConfig(id)`, `maxCreatorTaxBps()` and the curve's `feeBps()` / `creatorTaxBps()` are read live and the launch pins them with `previewLaunchEconomics`. Archive reads of 2026-09-02, for reference only: 0.0005 ETH, 1.00%, 4.2 ETH, 10%. |

## Deploy-time checks (deploy pipeline, docs/deploy.md)

The deploy workflow cannot reach the chain from the build environment either; it runs in GitHub Actions and
records its evidence in each run's job summary:

- **V1**: `eth_chainId` of the RPC in `deploy/robinhood-<network>.env` must equal 4663 / 46630, or nothing is
  deployed. A passing run is evidence for the chain id of that RPC only; the RPC URLs stay `verified: false`
  until checked against the official docs.
- **V3**: an `eth_call` that creates code executing PUSH0, TLOAD and MCOPY must succeed, or nothing is deployed.
  This shows the chain executes the cancun opcodes the build emits; it does not replace reading the official
  EVM-version documentation.
- **V11**: not checked; the pipeline deploys `SableMultisig` as the governor's multisig (owner decision).
- **V16 / V26**: stage 3 refuses until `SEQUENCER_FEED` and `MIN_EXECUTION_FEE` are filled in the env file.
