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
| V13 | BTC/USD feed | verified 2026-12-15 | Chainlink `0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251` on 4663: `description()` = "BTC / USD", `decimals()` = 8, live `latestRoundData` (answer 4529434057453, updatedAt 1797330328). Update cadence measured over 60 rounds (1797117092..1797330328): largest gap 15,215 s, about one round per hour on average. BTC-USD heartbeat set to 21,600 s (6 h, above the largest observed gap) + 3,600 s grace: a quieter feed puts the market close-only rather than trading on an old price. |
| V14–V15 | Stock feed semantics, market hours | deferred | Stock markets stay off. |
| V16 | L2 sequencer uptime feed | verified 2026-12-15 (none exists) | No Chainlink L2 sequencer uptime feed is listed for Robinhood Chain. `SEQUENCER_FEED=0x0` with `NO_SEQUENCER_FEED=true`; SableOracle then skips the uptime check and relies on per-market staleness (heartbeat + grace → close-only; past maxCloseStaleness → frozen). |
| V17 | Second price source (BTC-USD) | verified 2026-12-15 | Chainlink `0x0009cD492adf8167f9eEBf1293556A673530a21a` "CBBTC / USD", 8 decimals, live (answer 4519536234478). Used as the BTC-USD secondary with maxDeviation 100 bps: it tracks the collateral token itself, so a cbBTC depeg over 1% puts the market close-only. |
| V18–V20 | DEX liquidity, Uniswap addresses, contract holding | deferred | Spot desk shows "no verified liquidity" until V18/V19 pass; never fakes a quote. |
| V21 | sha256 precompile / header gas | deferred (partial) | Local execution gas measured by Foundry; chain-specific cost needs testnet. |
| V22–V24 | Bitcoin node, signet, custody tooling | deferred | |
| V25 | L1 data gas | deferred | |
| V26 | Keeper economics (MIN_EXECUTION_FEE) | verified 2026-12-15 | `executeOrder` max gas 717,930 (forge gas report, SablePerps suite); `cast gas-price` on 4663 = 20,004,000 wei (0.02 gwei) → 1.44e-5 ETH at L2 execution; doubled for the L1 data component (V25 unmeasured) → about 2.9e-5 ETH. At an ETH/BTC ratio of up to 0.07 that is ≤ 203 sats. `MIN_EXECUTION_FEE=300` sats (cbBTC units). |
| V27 | SLH-DSA gas | deferred | Twin vault NOT built (V27 unmeasured). |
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

### BTC pairing and the mainnet registry (2026-12-15, branch `claude/nifty-cannon-bps2pn`)

The chain RPC became reachable from the build container. The reads below were run with
`cast ... --rpc-url https://rpc.mainnet.chain.robinhood.com` (`cast chain-id` = 4663) at block 138501348, unless
stated otherwise. Nothing was broadcast from this container.

**Config flags.** Every entry in `packages/config/src/pons.ts` still has `verified: false`. The checks below passed,
but flipping the flags is an owner sign-off. The automated session was not allowed to flip them, so the web app
on 4663 still shows "Launching is not available on this network yet". To open launching, the owner sets
`verified: true` and `asOf: "2026-12-15"` on `factory`, `launchAndBuy` (L1) and `btcPair` (L7). `tokenPageBase` (L2)
may stay unverified: the "View on Pons" link stays hidden until it is verified.

| # | Item | Verdict | Evidence |
|---|---|---|---|
| L1 | Pons v2 factory and launch-and-buy router on 4663 | verified 2026-12-15 (chain checks passed; owner signed off) | `cast code` sizes: factory `0x7eD598Bc…EC7e` 24,177 bytes, router `0xe33E9E47…2948` 4,416 bytes. `factory.launchForwarder()` = router. `router.factory()` = factory. `launchFee()` = 500000000000000. `launchConfigCount()` = 1. `getLaunchConfig(0)` = (1e27, 100, 1.68e18, 4.2e18, 0, 200, true). `maxCreatorTaxBps()` = 1000. `canLaunch(0x…dEaD)` = true. `approvedPairTokens(0x0)` = **false**, so ETH-paired launches are closed on Pons right now. This does not matter here, because every launch from this app is paired with cbBTC. |
| L3 | `LaunchedToken` layout and curve reads | deferred (layout matches a live record; `register` not yet exercised) | `cast logs` on the factory's `TokenLaunched` (topic `0x8d4aad49…9607`) over the last 2,000,000 blocks: 780 launches. Pair tokens: ETH 630, USDG 54, NVDA 17, `0xbbb6…b373` 16, **cbBTC 10**, GME 10, and others. On cbBTC launch `0x3cda8a01…2cac` (curve `0x8600f573…3c87`, block 138439225), `getLaunchedToken` returns 15 words. It decodes with this repo's struct: pairToken = cbBTC, graduationThreshold 11795705, tickSpacing 200, phase 0, exists true, and deployer equals the event's deployer topic. On the curve: `pairToken()` = cbBTC, `isNativeQuote()` = false, `token()` / `factory()` match, `launchedAt()` = 1797312974, `getReserves()` = (4758440, 9.9156e26), `realQuoteReserve()` = 40158, `feeBps()` = 100, `reservedTokens()` = 2.857e26, `launchSupply()` = 1e27. The first successful `register` on the deployed registry completes L3. |
| L7 | BTC pair token on 4663 | verified 2026-12-15 (chain checks passed; owner signed off) | **Chosen: cbBTC `0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4`.** Archive sources: `robinhood-chain/_raw/pools-2026-09-19/pairs.json` (DEX Screener, chainId "robinhood", a v4 pool quoted in "Coinbase Wrapped BTC") and a Robinhood Chain Blockscout token capture (decimals 8). Chain: `cast code` 1,182 bytes. `symbol()` = "cbBTC". `name()` = "Coinbase Wrapped BTC". `decimals()` = 8. `factory.approvedPairTokens(cbBTC)` = **true**. `factory.pairTokenEconomics(cbBTC)` = (4718282, 11795705, 8): phantom 0.04718282, threshold 0.11795705 cbBTC (2.5×). The economics decimals match the token. `previewLaunchEconomics(0, cbBTC)` = `0xfbc700cb…425c`. **Rejected: WBTC `0xF6D226f9Dc15d9bB51182815b320D3fBE324e1bA`.** Its only source, the Noxa docs capture `launchpads/noxa/pages/63-docs-contracts-noxa-fun-today.md`, lists it under **Merlin (chain 4200)**, not Robinhood. `cast code` on 4663 returns empty (0 bytes). Re-check commands: `cast code <btc>`; `cast call <btc> "symbol()(string)"`; `cast call <btc> "decimals()(uint8)"`; `cast call <factory> "approvedPairTokens(address)(bool)" <btc>`; `cast call <factory> "pairTokenEconomics(address)(uint256,uint256,uint8)" <btc>`. The app reads all of these live and opens signing only when approved, with nonzero economics and decimals equal to the token's. |
| L8 | LaunchRegistry deployed on 4663 | recorded | Deployed by the owner's session, not from this container. Address `0xADF1562f67CC93C9C74f62d6185E1a93f458f436`, tx `0xbfbd13e1369d6c29456b4bed81c273d3f4e9ac73964ba779f0ae0668dbd6b7c2`, block 138504324, status 1, from `0x0B504A308Cf25fF150C79be4090656945C1b4323`, source commit `64b8d7c`. Read back here: `ponsFactory()` = `0x7eD598Bc…EC7e`, `pairToken()` = cbBTC, `registrationWindow()` = 86400, `launchCount()` = 0. Runtime bytecode compared with `forge build --offline` at this commit: 8,722 bytes, identical once the immutable slots are masked (metadata included). Recorded in `deployments/4663.launch.json` and merged into `deployments/4663.json` as `contracts.LaunchRegistry`. |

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
- **V16 / V26**: stage 3 refuses until `SEQUENCER_FEED` and `MIN_EXECUTION_FEE` are filled in the env file
  (mainnet: filled 2026-12-15, see the table above).
