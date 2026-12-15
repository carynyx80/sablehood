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
