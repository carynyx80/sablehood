# Sablehold — post-quantum, sats-margined perp DEX on Robinhood Chain. Full build prompt (v1)

> Product name: **Sablehold**. Suggested ticker: **$SABLE**. Every user-visible string, color, logo path, domain, link, ticker and the sats-token name live in `src/config/brand.ts` (plus `src/config/copy.ts` for long copy). Nothing else in the codebase hard-codes the name.
>
> Tagline (placeholder, editable in brand.ts): **"Hold Bitcoin. Trade the world. Keep the keys quiet."**
>
> This prompt builds on the Qcloak spec. The post-quantum core (WOTS+ spec, vault contract, verifier, KAT system) is reproduced, renamed, in **Appendix Q** and is normative. Where this document says "Q5.6" or "QV12" it means that appendix.

---

## 0. Read this first — rules for the builder (Claude Code)

1. **This prompt is the spec.** Where it gives exact bytes, names, numbers or orders, implement exactly that. Where something is marked **[VERIFY]**, check it against the live chain or the official docs at build time, write what you found in `docs/verification-log.md` (command, output, date), and only then use it. Never guess a [VERIFY] value. Numbers marked **[DEFAULT]** are starting risk parameters chosen by design, not facts about the world; they live in `packages/config/src/risk.ts`, are bounded on-chain, and Carynyx may change them.
2. **Three stages, each shippable on its own.** Stage 1 (Vault + Spot stock desk), Stage 2 (BTC deposits → sats), Stage 3 (Perps + liquidity pool). A stage is "shipped" only when its own Definition of Done (section 19) is fully ticked. Later-stage code may exist in the repo but is compiled out of the web bundle and not deployed until its stage ships (feature flag `NEXT_PUBLIC_STAGE` = 1, 2 or 3; CI checks that stage-gated routes 404 below their stage).
3. **No stubs, no mocks, no placeholders in production paths.** Every button does the real thing against the real chain. Mocks are allowed **only** in test files, in a Bitcoin regtest harness used by tests, and in an e2e-only wallet connector compiled out of production builds (CI fails if `E2E_WALLET` code is in the production bundle). No `TODO`, `FIXME`, `mock`, `dummy`, `lorem` or hard-coded fake data in `apps/*/src` (CI grep).
4. **Never fabricate.** No invented TVL, volume, open interest, APR, user counts, gas numbers, reserve figures, audit claims, partner logos or quotes. A number on screen must be (a) read live from a chain (Robinhood Chain or Bitcoin), (b) a config entry with `sourceUrl` + `asOf`, or (c) a measurement written by a test run into `docs/measurements.json`. No "APR" or "yield" figure is ever shown as a promise; pool returns are shown only as realised history with the period stated.
5. **Original work.** Sablehold combines *mechanics* seen in several public products (a sats-priced BTC deposit/perps exchange, a stock-paired Rune market, a WOTS+ vault, a dual-signature post-quantum L1). All copy, visuals, illustrations, logo, sounds and code are written fresh. Never copy another product's text, assets or color values, and never name or imitate another product in the UI, code, docs or metadata.
6. **Honesty in the UI.** An "Unaudited" badge on every vault, bridge, pool and trade screen until `brand.audit.reportUrl` is set. A "Custodial bridge" badge on every screen that touches BTC deposits or withdrawals, always (it does not go away after an audit). Banned words (CI grep): "unhackable", "military-grade", "guaranteed", "risk-free", "trustless bridge", "insured", "passive income", "APY guaranteed", any profit language.
7. **Secrets only in env vars.** Commit `.env.example` files with names only. gitleaks in CI. Custodian Bitcoin private keys never touch this repo, CI, Railway or Vercel (section 6.4).
8. **Do not post, DM or message anyone** on any platform as part of this build. Launch copy is drafted to `docs/launch-drafts.md` for Carynyx.
9. **Done means done.** Declare a stage complete only when every box of its section 19 list is ticked with evidence (test output, screenshot path, log line, tx hash). If a box cannot be ticked, say which and why.

---

## 1. What Sablehold is

Sablehold is **a Bitcoin-margined trading venue on Robinhood Chain whose withdrawals a quantum computer can't push through with a wallet key alone.**

You bring BTC. It becomes **sats on Robinhood Chain** (one token unit = one satoshi). With sats as margin you trade **perpetuals on tokenized stocks (Robinhood Chain Stock Tokens) and on BTC**. The other side of every trade is an **open liquidity pool** that anyone can fund with sats. Anything you are not trading sits in an **optional post-quantum vault**: withdrawals need your wallet *and* a one-time hash-based signature, so a stolen or quantum-broken wallet key gets only one slow, visible, cancellable move.

Four ideas, combined:

| Idea | What Sablehold does with it |
|---|---|
| Sats-native BTC exchange | BTC deposits checked on Robinhood Chain against Bitcoin block headers with Merkle proofs; minted 1 unit = 1 sat; burned on withdrawal and paid out on Bitcoin; perps margined in sats |
| Stock-paired markets | Stock Tokens priced in sats everywhere; a spot desk for Stock Tokens; perps on STOCK/BTC |
| WOTS+ one-time-key vault | The Qcloak vault, unchanged in mechanics (Appendix Q), including the "exit closes the account" fix for the wallet-only drain hole |
| Two independent signatures | Every sensitive action needs two signatures from different maths: ECDSA (curve) + WOTS+ (hash). Admin actions need a multisig + a guardian WOTS+ signature + a timelock. An optional third, lattice-free SLH-DSA check is measured and only enabled if gas allows (V27) |

Plus **$SABLE**, a token that lives **outside** the core contracts: stakers get a share of protocol fees, part of fees buys back and burns $SABLE, and holder tiers earn trading-fee rebates (section 14).

### 1.1 The three stages

| Stage | Ships | Works without the later stages because |
|---|---|---|
| **1. Vault + Spot** | Post-quantum vault (ETH, WETH, USDG, Stock Tokens); Spot desk that swaps Stock Tokens against WETH/USDG through existing on-chain liquidity with prices *also shown in sats* (BTC/USD oracle); /scan exposure checker; /proof, /contracts, /status | It needs no bridge and no pool. Sats pricing is display-only from an oracle |
| **2. BTC in, sats out** | Bitcoin header relay; per-user BTC deposit addresses; SPV-proven minting of sats; burn-to-withdraw with SPV-proven payouts; caps, rate limits, proof of reserves, pause; sats accepted in the vault and the spot desk | It adds an asset; the vault and spot desk already work |
| **3. Perps** | Liquidity pool (sats); perps on BTC (inverse, USD-quoted) and Stock Tokens (STOCK/BTC, linear in sats); keepers; funding; liquidations; circuit breakers; margin-account quantum mode | It uses sats from stage 2 and the PQ core from stage 1 |

$SABLE (section 14) can launch at any stage; the app only needs its address.

### 1.2 Feature parity list (what must exist when stage 3 ships)

| Area | Must exist |
|---|---|
| Contracts (PQ core) | WotsVerifier, SableVault, SableVerifierRouter, EcdsaVerifier, SableKeys (Appendix Q). Immutable |
| Contracts (bridge) | BtcHeaderRelay, SableSats (ERC-20, 0 decimals), DepositRegistry, SableBridge (mint/burn, caps, rate limit, pause), ReserveLedger |
| Contracts (perps) | SablePool (LP shares), SablePerps (accounts, positions, orders, funding, liquidation), SableOracle (adapters, staleness, deviation, market hours, sequencer check), SableRiskConfig (bounded params), PqGuard (quantum mode for margin accounts) |
| Contracts (governance) | SableGovernor (multisig + guardian WOTS+ + timelock), FeeCollector (core-side, token-agnostic) |
| Contracts (token side) | $SABLE ERC-20, SableStaking, SableBuyback, SableRebates (Merkle distributor). None referenced by core |
| App | /vault (Qcloak flows), /spot, /bridge, /trade, /pool, /portfolio, /reserves, /scan, /proof, /contracts, /status, /stake, docs, guides, answers |
| Backend (Railway) | api, indexer (Robinhood Chain), btc-watcher (Bitcoin), relayer (headers + cancelExit), keepers (order execution, liquidation, funding pokes), reserves job, custody signer (separate, section 6.4) |

### 1.3 Deliberately NOT built
- No "trustless bridge" claim. The BTC side is custodial (section 6). The design limits and exposes that trust; it does not remove it.
- No order book, no off-chain matching engine. Pool-counterparty perps with oracle pricing.
- No own AMM for Stock Tokens in stage 1; the spot desk routes to existing on-chain liquidity only.
- No leverage on the spot desk. No lending. No cross-chain messaging beyond the Bitcoin SPV path.
- No Q-Day betting pool or prediction market.
- No protocol fee inside the vault; no pause in the vault (Appendix Q rules stand).
- No yield promises; no "points" programme.

### 1.4 Trust model in one table (put this on /docs/trust)

| Part | Who can take your money | How Sablehold limits it |
|---|---|---|
| Vault | Nobody without your one-time key; with only your wallet key, after 14 visible days | Appendix Q |
| Sats (bridge) | The custodian signer set (2-of-3 [DEFAULT]) holding the BTC | Per-deposit cap, rolling mint rate limit, global supply cap, published reserve addresses, on-chain reserve check that halts minting, pause, SLA alarms, honest badge |
| Pool / perps | Bad oracle data; bad risk parameters; contract bugs | Two-source oracle with deviation check, staleness, market-hours and sequencer checks, circuit breakers, profit cap reserved at open, OI caps, bounded params behind a timelock |
| Admin | The governor | Can change only bounded risk params, pause new risk, and swap oracle adapters, each behind multisig + guardian WOTS+ + 48 h timelock [DEFAULT]. Can never move user balances |

---

## 2. Robinhood Chain facts ([VERIFY] each at build time against docs.robinhood.com/chain)

Values carried over from the Qcloak research (official Robinhood Chain docs read on 2026-12-14; a live `eth_chainId` on the public mainnet RPC returned `0x1237` = 4663). Re-verify all of them (V1, V2).

| Item | Mainnet | Testnet |
|---|---|---|
| Chain id | 4663 | 46630 |
| Gas token | ETH | ETH |
| Public RPC (rate-limited) | https://rpc.mainnet.chain.robinhood.com | https://rpc.testnet.chain.robinhood.com |
| Alchemy RPC | https://robinhood-mainnet.g.alchemy.com/v2/{API_KEY} | https://robinhood-testnet.g.alchemy.com/v2/{API_KEY} |
| Explorer | https://robinhoodchain.blockscout.com | https://explorer.testnet.chain.robinhood.com |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` | [VERIFY] |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | [VERIFY] |
| Stack | Arbitrum L2 (Orbit/Nitro), Ethereum blobs for DA | same |

Stock Tokens (per the official docs as recorded in the Qcloak research): ERC-20, 18 decimals, one contract per ticker, issued by Robinhood Assets (Jersey) Limited; Chainlink price feed per token; corporate actions via ERC-8056 `uiMultiplier()`. The official Token Contracts page is the **only** allowlist source.

### 2.1 Open items — verify at build time, never guess

V1–V12 keep their Qcloak meaning (chain ids/RPCs, WETH/USDG, EVM version, Blockscout verify, Stock Token list, Chainlink stock feeds, Stock Token transfer restrictions, public RPC limits, Bitcoin data API, Q-Day sources, Safe availability, PQ gas). New items:

| # | Item | How to verify | If it fails |
|---|---|---|---|
| V1–V12 | As in the Qcloak spec (see Appendix Q references) | Same | Same |
| V13 | **BTC/USD price feed on Robinhood Chain** (Chainlink or other) — address, decimals, heartbeat, deviation threshold | Official oracle docs; `latestRoundData()` live on 4663 and 46630 | Sats pricing is not shown; stage 2 may ship (mint/burn needs no price) but **stage 3 is blocked** |
| V14 | Stock feed semantics: price per token or per share? Does it already include `uiMultiplier`? | Docs + compare feed × multiplier against the issuer's stated reference on a corporate-action example | Adapter normalises to "USD per 1e18 raw token units"; document the formula with the evidence |
| V15 | Stock feed **market-hours** behaviour (does the feed stop updating outside US market hours / weekends / holidays? heartbeat?) and whether Stock Tokens transfer 24/7 | Watch `updatedAt` over a weekend on mainnet; docs | Encode a market-hours calendar in SableOracle (section 7.3); never open new positions on a stale stock price |
| V16 | **L2 sequencer uptime feed** on Robinhood Chain | Chainlink docs for the chain | If none: use the Arbitrum precompile/heartbeat approach the docs recommend; if no method exists, add a 30-min [DEFAULT] grace after any detected gap in block timestamps |
| V17 | A **second price source** for each market (e.g. Pyth or RedStone on 4663, or a Uniswap v3 TWAP on a deep pool) | Docs + live reads | Market runs single-source with **half** the OI cap and a tighter staleness window; UI shows "single oracle" |
| V18 | Existing **DEX liquidity for Stock Tokens** on 4663 (which venues: Uniswap v3/v4 deployments, pool addresses, fee tiers, depth) | Uniswap deployment docs for the chain + on-chain factory `getPool` + quoter calls | Spot desk shows only pairs with a live pool and quote; others "no on-chain liquidity" |
| V19 | Uniswap Universal Router / Permit2 / Quoter addresses on 4663 | Official Uniswap deployments page; `cast code` | Use SwapRouter02 + QuoterV2 if those exist; else stage 1 spot desk ships as "quotes only" with a clear note — never fake a fill |
| V20 | Whether Stock Tokens can be held by arbitrary contracts (vault, perps don't hold them, but the vault does) and any allowlist/KYC gating on transfer | Fork test transfers into a fresh contract | Per-token warning; exclude tokens that revert |
| V21 | Solidity `sha256` precompile cost on 4663 and Bitcoin header verification gas (80-byte double-SHA256 + target check) | Testnet measurement | Batch headers; publish only measured numbers |
| V22 | Bitcoin node / API: Bitcoin Core RPC (own node on Railway or a provider) for headers, raw txs, Merkle proofs (`gettxoutproof`) | Run against mainnet and signet | Use two independent sources and compare; never a single API for minting evidence |
| V23 | Bitcoin **signet/testnet4** availability for staging | Faucet + node sync | Use regtest for CI and signet for staging |
| V24 | Custody tooling: hardware signers / HSM / multisig coordinator that supports P2WSH 2-of-3 with descriptors (e.g. Bitcoin Core descriptor wallets + PSBT) | Dry-run on signet | Do not ship stage 2 on mainnet |
| V25 | Arbitrum L1-data gas for large calldata (Bitcoin tx proofs, 2,500-byte WOTS+ sigs) | `eth_estimateGas` + receipt `gasUsedForL1` on testnet | Publish measured; set UI warnings |
| V26 | Keeper economics: real gas per `executeOrder` / `liquidate` on 4663 | Testnet + fork | Set execution fee from measurement × safety factor |
| V27 | **Gas cost of an optional SLH-DSA (SHA2-128s) on-chain verification** as the "second post-quantum signature" | Port/compile a verifier, measure on testnet with real 7,856-byte signatures, incl. L1 data component | If over the budget in risk.ts (stored as gas units, [DEFAULT] 3,000,000) do **not** enable scheme 3 for users; keep it for governor-only actions or drop it; log the number |
| V28 | Legal/regulatory constraints on **derivatives referencing Stock Tokens** and on serving users by region | Lawyer review (Carynyx) | Stage 3 stock markets stay off; BTC perp only, or nothing |
| V29 | Stock Token corporate actions (splits, dividends) — how `uiMultiplier` changes and whether feeds jump | Docs + historical events | Auto-pause the market (close-only) when the multiplier changes; resume after governor confirms |
| V30 | Existing tokens named "SABLE" / "Sablehold" on 4663 and domain/handle availability | DexScreener/Blockscout search; registrar | Carynyx decides; never claim another token |

---

## 3. Architecture

~~~
sablehold/
  apps/
    web/          Next.js 15 (App Router) + TypeScript + Tailwind v4 + motion   -> Vercel
    api/          Fastify (status, quotes, scan proxy, reserves, relay intake)  -> Railway "api"
    indexer/      viem log indexer (Robinhood Chain) -> Postgres                -> Railway "indexer"
    btc-watcher/  Bitcoin Core RPC client: headers, deposits, payouts, UTXOs   -> Railway "btc-watcher"
    relayer/      submits headers, deposit proofs, payout proofs, cancelExit    -> Railway "relayer"
    keepers/      order execution, liquidations, funding pokes, market-hours   -> Railway "keepers"
    reserves/     proof-of-reserves job + attestation submitter                -> Railway "reserves"
  custody/        OFFLINE tooling only (PSBT builder/checker). Never deployed. Section 6.4
  packages/
    contracts/    Foundry, Solidity 0.8.26
    wots/         TS WOTS+ (Appendix Q)
    wots-ref/     Python WOTS+ reference + KAT generator (Appendix Q)
    btc/          TS Bitcoin header/tx/merkle library (verify-only)
    btc-ref/      Python Bitcoin reference + KAT generator
    perps-math/   TS port of the perps math (quotes, liquidation price, funding)
    perps-ref/    Python Decimal reference of the perps math + KAT generator
    config/       brand.ts, copy.ts, chains.ts, tokens.ts, markets.ts, risk.ts, sources.ts
    abi/          generated from forge artifacts
    offline/      single-file verifier (WOTS vectors + BTC vectors + build hashes)
  kat/            wots.json, digests.json, proof-vectors.json, btc.json, perps.json
  docs/           verification-log.md, measurements.json, build-hashes.json, threat-model.md, trust.md, phases.md
~~~

- pnpm + Turborepo, Node 22 LTS, TS strict, ESLint, Prettier. viem everywhere; wagmi v2 + RainbowKit. Postgres (Railway) via Drizzle; chains are the source of truth; DB rebuildable.
- `src/config/brand.ts` lives at `packages/config/src/brand.ts`, re-exported as `@sablehold/config`; `apps/web/src/config/brand.ts` re-exports it.
- Contracts global rules (all core contracts): Solidity 0.8.26, OpenZeppelin v5 pinned, no proxy, no `delegatecall`, no `selfdestruct`, no `tx.origin`, no upgradeability. ReentrancyGuard on every external state-changing function that moves tokens. CI opcode-aware check for DELEGATECALL/SELFDESTRUCT in deployed bytecode.
- **Separation:** the vault never references the bridge, the pool, the perps or the token. The perps reference SableSats, the pool, the oracle and the risk config only. Token-side contracts read core events/balances; core never reads them.

---

## 4. Post-quantum core and the "two signatures" rule

### 4.1 The vault (stage 1)
Implement **Appendix Q exactly** with names `SableVault`, `WotsVerifier`, `SableVerifierRouter`, `EcdsaVerifier`, `SableKeys` and crypto tags `sablehold/v1/...`. That includes, unchanged:
- wallet + one-time WOTS+ fast withdraw; 1,024 keys per root; used keys refused forever;
- 14-day wallet-only exit, executable for 7 more days, cancellable by anyone holding a one-time signature;
- **the drain-hole fix:** an executed exit closes the account permanently and retires its root; a closed account can never set a root or deposit again; a root can be registered by one account ever; retired roots never return. (Without this, an attacker holding only the wallet key could get one exit through, register their own tree and drain the rest instantly.)
- rotation clears a pending exit; deposits require a root; self-only deposits; owner can only sweep surplus; no pause, no caps, no fee.
- From stage 2, SableSats is just another ERC-20 in the vault (0 decimals; UI shows "sats").

### 4.2 PqGuard — quantum mode for margin accounts (stage 3)
Margin accounts in SablePerps can opt into the same protection. Factor the root/leaf/exit logic of Appendix Q into an abstract contract `PqGuard` (internal functions, no external calls except the immutable verifier) and have **both** SableVault and SablePerps inherit it. SableVault's behaviour and KATs must be byte-for-byte unchanged by the refactor (the Appendix Q test suite runs against it unchanged). Seeds already bind the contract address (`ctx = chainId ‖ contract ‖ epoch`), so one mnemonic yields an unrelated tree for the vault and for the margin account.

Margin quantum mode rules:
- `setRoot` on SablePerps turns quantum mode on for that account. It cannot be turned off; it can be rotated.
- With quantum mode on, collateral may leave the margin account in two ways only:
  1. `withdrawCollateral(to, amount, leaf, sig)` — wallet + WOTS+ over `marginWithdrawDigest` (section 4.4). Any `to`.
  2. The 14-day wallet-only margin exit (below). There is **no** other wallet-only path out: not even "move to my vault", because the vault accepts self-deposits only, so funds would pass through the (possibly compromised) wallet first. The UI explains this and offers "withdraw with key → vault deposit" as the normal route.
- 14-day wallet-only margin exit: same state machine as Q7.3. It **requires no open positions** at execution (open positions must be closed first; closing positions is allowed with the wallet alone, because closing cannot move funds out). Execution closes the margin account permanently (same drain-hole fix).
- Without quantum mode: ordinary wallet-only withdrawals of free collateral.
- Trading actions (open, close, modify, cancel orders) use the wallet alone, so trading stays fast. Funds can't leave the account in quantum mode without the hash key, which is what matters.

### 4.3 Two independent signatures (the Nostra-style rule, applied to EVM)
Every action that moves value *out of a protected place* or changes *who controls it* needs two signatures from unrelated maths:

| Action | Signature 1 (curve) | Signature 2 (hash) | Optional 3 |
|---|---|---|---|
| Vault withdraw / rotate | wallet ECDSA (`msg.sender`) | WOTS+ one-time | SLH-DSA (V27) |
| Margin withdraw (quantum mode) | wallet ECDSA | WOTS+ one-time | SLH-DSA (V27) |
| Governor actions (section 8) | multisig ECDSA threshold | guardian WOTS+ one-time | SLH-DSA (V27) |
| Bridge unpause / cap raise | multisig | guardian WOTS+ + timelock | — |

Optional scheme 3: if V27 passes, deploy `SlhDsaVerifier` (scheme id 3 in the router for discovery) and an **immutable** reference in a separate `SableVaultTwin` deployment where `setRoot` also takes an SLH-DSA public key and withdrawals require both WOTS+ and SLH-DSA. Users choose "Vault" or "Twin vault" (separate contracts; the original vault is untouched). If V27 fails, Twin vault is not built and the docs say why, with the measured number.

### 4.4 Extra digests (same encoding rules as Q4/Q6)
~~~
MARGIN_WITHDRAW_TAG = keccak256("sablehold/v1/margin-withdraw")
MARGIN_ROTATE_TAG   = keccak256("sablehold/v1/margin-rotate")
MARGIN_CANCEL_TAG   = keccak256("sablehold/v1/margin-cancel")
GOV_TAG             = keccak256("sablehold/v1/governor")

marginWithdrawDigest = keccak256(abi.encode(MARGIN_WITHDRAW_TAG, block.chainid, address(perps), account, root, token, to, amount, uint256(leaf)))
marginRotateDigest   = keccak256(abi.encode(MARGIN_ROTATE_TAG,   block.chainid, address(perps), account, oldRoot, newRoot))
marginCancelDigest   = keccak256(abi.encode(MARGIN_CANCEL_TAG,   block.chainid, address(perps), account, root, uint256(exitNonce)))
govDigest            = keccak256(abi.encode(GOV_TAG, block.chainid, address(governor), proposalId, target, keccak256(callData), eta))
~~~
All appear in `kat/digests.json` and as public views.

---

## 5. Stage 1 — Vault + Spot stock desk

### 5.1 Vault
Appendix Q, plus the Stock Token handling already specified there (raw accounting, `uiMultiplier` display-only, per-token warnings from V7/V20).

### 5.2 Spot desk (/spot)
A clean swap screen for **Stock Tokens ⇄ WETH / USDG / ETH** (and SableSats from stage 2) that routes to **existing on-chain liquidity** (V18, V19). No Sablehold AMM and no Sablehold contract in the swap path in v1: the browser calls the official router directly with the user's wallet, so Sablehold never holds spot funds.
- **Quotes:** on-chain quoter calls (V19) for every candidate route of ≤ 2 hops over pools found by factory `getPool` for allowlisted tokens and fee tiers; pick best `amountOut` net of estimated gas. Show route, price impact computed from the pool's current price vs the quote, and minimum received.
- **Prices in sats:** every amount shows a secondary line "≈ n sats" computed as `usd × 1e8 / btcUsd` from V13 feeds (oracle time shown). Hidden if V13 fails.
- **Slippage:** default 0.5% [DEFAULT], user-set 0.1–5% with warnings above 1%. `amountOutMinimum` always set. Deadline 10 minutes [DEFAULT].
- **Approvals:** exact-amount approvals (or Permit2 per-swap signatures if V19 confirms Permit2), never unlimited by default.
- **Safety checks before the swap button enables:** token in allowlist (V5); oracle-vs-pool deviation ≤ 3% [DEFAULT] else red "pool price differs from the reference price by x%" and require an extra confirm; market-hours note for stocks (V15) — "reference price is from the last market close"; the issuer disclaimer link.
- **Stock in sats board:** /spot landing shows each allowlisted Stock Token with: oracle price in USD and in sats, 24 h change from the feed's own rounds, whether an on-chain pool exists, pool depth read live (liquidity at ±2% computed from ticks). No volume or market cap unless computed from chain data in the indexer with the window stated.
- "Deposit to vault after swap" toggle: after a successful swap, offers the vault deposit flow for the received token.
- No fee in v1. (If Carynyx later wants an interface fee, it must be an on-chain parameter of the official router path verified in V19 and shown before signing.)

### 5.3 Stage 1 pages
/, /vault, /spot, /scan, /proof, /contracts, /status, /docs, /guides, /answers, /legal. The /scan, /proof, /offline, /contracts behaviour is as in the Qcloak spec sections 12.2–13 (same rules: 28 vectors, "unavailable" never "pass", code-hash check, offline single file, exposure verdicts without fake precision), re-branded.

---

## 6. Stage 2 — BTC deposits → sats (custodial, SPV-checked)

### 6.1 Honest framing (put this, in Sablehold's own words, at the top of /bridge and /docs/bridge)
- The BTC you deposit is held by a **custodian signer set** (2-of-3 multisig [DEFAULT], keys on separate hardware, held by separate people — names/roles published on /reserves). If enough signers collude or are compromised, deposited BTC can be stolen. Nothing on Robinhood Chain can prevent that.
- What the contracts *do* guarantee: sats are minted **only** for a Bitcoin payment that is proven on-chain (header chain with enough work + Merkle inclusion + exact output to your registered deposit script + confirmations), each output only once, within caps and rate limits. Withdrawal requests are recorded on-chain and payouts are proven back on-chain, so late or missing payouts are publicly visible.
- Proof of reserves is shown live; when attested reserves fall below supply, minting stops automatically.

### 6.2 Contracts
**`SableSats`** — ERC-20, name/symbol from brand.ts at deploy (default "Sable Sats" / "sbSATS"), **0 decimals** (one unit = one satoshi). Mint and burn only by SableBridge (immutable). No pause, no blacklist on the token itself.

**`BtcHeaderRelay`** — permissionless Bitcoin header chain on Robinhood Chain.
- Initialised once at deploy with a checkpoint: a mainnet header at a retarget boundary (height divisible by 2016) chosen ≥ 100 blocks deep at deploy time, its height, its chainwork and the epoch start timestamp — all read from two independent sources (V22) and recorded in the verification log.
- `submitHeaders(bytes headers)` (multiple 80-byte headers): for each: `prevHash` links to a stored header; `hash = sha256(sha256(header))` (little-endian as uint256) ≤ target decoded from `nBits`; `nBits` equals the expected value — same as parent within an epoch, and at a 2016 boundary recomputed exactly as Bitcoin Core does (actual timespan clamped to [timespan/4, timespan×4], new target = old × actual / 1,209,600, capped at the PoW limit, encoded back to compact); timestamp > median of previous 11 [stored ring buffer]; accumulate chainwork (`2^256 / (target+1)`). Store `hash → {height, chainwork, merkleRoot, timestamp, parent}`.
- **Best chain** = most chainwork; reorgs handled naturally; `confirmations(blockHash)` = bestHeight − height + 1 if the block is an ancestor of the best tip (checked by walking a stored height→hash index for the best chain, updated on reorg).
- Testnet deployments run against signet/regtest headers (signet uses a challenge, not raw PoW difficulty rules; for signet accept a `SIGNET_MODE` immutable flag that skips the retarget check but **mainnet bytecode is built with it hard-off** and CI asserts that).
- No admin. Anyone (including the relayer service) can submit headers.

**`DepositRegistry`** — maps a Bitcoin deposit script to a Robinhood Chain account.
- Deposit address for account index `i` = P2WSH `sortedmulti(2, xpubA/0/i, xpubB/0/i, xpubC/0/i)` (BIP-67 key sort; descriptor published on /reserves with the three xpubs and their fingerprints). [DEFAULT 2-of-3.]
- `requestAddress()` by an account assigns the next index `i` (one per account) and emits `AddressRequested(account, i)`.
- The **operator** (a hot key held by the btc-watcher, not a custody key) posts `registerScript(account, i, scriptHash)` where `scriptHash = sha256(witnessScript)` for that index. The browser **independently derives** the address from the published xpubs and index using `@scure/bip32` and refuses to display it if the derived `scriptHash` differs from the on-chain value. Mismatch → red error + "do not send", reported to /status.
- One script ↔ one account forever. Scripts can't be reassigned.

**`SableBridge`** — mint and burn.
- `proveDeposit(bytes32 blockHash, bytes rawTx /*non-witness serialization*/, bytes32[] merkleProof, uint256 txIndex, uint32 vout)` — anyone may call (relayer or user):
  1. `confirmations(blockHash) ≥ minConf` (6 [DEFAULT], bounded 3–100).
  2. `txid = sha256(sha256(rawTx))`; Merkle proof against the header's `merkleRoot` with Bitcoin's double-SHA256 pairing and the given `txIndex`; **reject 64-byte rawTx** (Merkle second-preimage trick) and reject proofs whose length doesn't match a plausible tree height (≤ 24 levels).
  3. Parse `rawTx` (version, vin count/varints, vout list; segwit marker must be absent because this is the stripped serialization); take output `vout`: scriptPubKey must be `0x0020 ‖ scriptHash` registered to an account; value in sats.
  4. `(txid, vout)` never used before.
  5. Value ≥ `minDeposit` (e.g. 10,000 sats [DEFAULT]) and ≤ `perDepositCap` ([DEFAULT] 0.1 BTC = 10,000,000 sats while unaudited). Over-cap deposits are **not** minted; they are marked `OverCap` and refunded on Bitcoin by the custodians to an address the depositor sets through a WOTS-free, wallet-signed request (they are visible on /reserves until refunded).
  6. Rolling 24 h mint limit (token-bucket on-chain; [DEFAULT] 2 BTC/24 h) and `globalSupplyCap` ([DEFAULT] 10 BTC while unaudited). If the bucket is empty the deposit is **queued** (`Queued`) and mintable later by calling `mintQueued(id)` — never lost.
  7. `reserveHealthy()` (6.3) must be true; else queue.
  8. Mint value to the account; emit `Deposited(account, txid, vout, sats, blockHash)`.
- `requestWithdrawal(bytes btcScript, uint64 sats, uint64 maxFeeSats)`: script must be a standard P2WPKH, P2WSH, P2TR or P2PKH/P2SH output script (validated by pattern); `sats ≥ minWithdrawal` ([DEFAULT] 20,000); burn `sats` from caller; record `Withdrawal{id, account, script, sats, maxFeeSats, requestedAt, state=Pending}`; emit. The user receives `sats − actualFee` (fee ≤ maxFeeSats) on Bitcoin.
- `provePayout(uint256[] ids, blockHash, rawTx, proof, txIndex, uint32[] vouts)`: proves the custodians' Bitcoin payout tx contains, for each id, an output paying the exact script ≥ `sats − maxFeeSats`, with ≥ minConf; marks `Paid` and stores `txid`. Anyone can call.
- **SLA:** a Pending withdrawal older than `payoutSla` ([DEFAULT] 24 h) is `Overdue` (view). If any withdrawal is Overdue, `proveDeposit` still records deposits but **minting stops** (queue) until none are overdue. /status goes red.
- **Pause:** `pauseGuardian` (a 1-of-n fast key set, separate from the governor) can pause **minting and new withdrawal requests** instantly. Pause can't touch balances, can't cancel pending withdrawals, can't mint, can't burn others' tokens. **Unpause and every cap/limit change go through SableGovernor** (multisig + guardian WOTS+ + timelock, section 8). Pause auto-expires after 14 days [DEFAULT] unless renewed through the governor, so a lost guardian key can't freeze the bridge forever.
- No admin function can mint. Ever. (Invariant B1.)

### 6.3 Proof of reserves
- **Reserve set** = every registered deposit script + the custodians' change/consolidation scripts (declared on-chain in `ReserveLedger.addReserveScript` via the governor, each with its descriptor). Published on /reserves.
- **reserves job** (Railway): every 10 minutes [DEFAULT] sums confirmed (≥ minConf) UTXOs of all reserve scripts from **two independent Bitcoin sources** (V22); if both agree, posts `attest(btcHeight, blockHash, totalSats, utxoSetRoot)` to ReserveLedger, where `utxoSetRoot` is a Merkle root of the sorted UTXO list (txid, vout, value, script) — the list itself is published on /reserves and in the API, so anyone can recompute both the total and the root.
- On-chain: `reserveHealthy()` is true iff (a) `attested.totalSats ≥ SableSats.totalSupply() + Σ sats of withdrawals not yet Paid` (burned sats still owed on Bitcoin are a liability), (b) `attested.blockHash` is in the relay's best chain with ≥ minConf, and (c) the attestation is ≤ `maxAttestationAge` ([DEFAULT] 2 h) old. Any false → minting stops (deposits are still recorded and queued).
- Honesty note in UI: an attestation is a claim by the reserves job about UTXOs; the contract can check the block is real but **cannot** check UTXO inclusion without a UTXO-set commitment Bitcoin doesn't have. /reserves therefore links every UTXO to two public explorers so users can check themselves.
- Stretch (optional phase): spot-check proofs — anyone can challenge a listed UTXO by proving (SPV) a later tx spending it to a non-reserve script; a successful challenge marks the attestation invalid and stops minting.

### 6.4 Custody (off-repo, documented)
- Three keys on three different hardware signers held by three different people [Carynyx decides who; never committed]. PSBT workflow: `custody/` CLI builds unsigned payout PSBTs from on-chain Pending withdrawals and the reserve UTXO list, **checks** every output against on-chain requests (exact script, amount, fee ≤ maxFee), prints a human summary; signers sign on hardware; finalise; broadcast; relayer proves payout.
- The custody CLI refuses any output not matching an on-chain request or a declared reserve script (change). Unit tests for that refusal.
- No custody private key in env vars, Railway, Vercel, CI or this repo. The operator key that registers scripts and the relayer key cannot move BTC.
- Docs: what happens if a signer is lost (2-of-3 continues; rotate to new descriptor via governor, migrate reserves, publish), if two are compromised (funds at risk — stated plainly).

### 6.5 Stage 2 UI (/bridge, /reserves)
- **Deposit:** connect → "Get my deposit address" (requestAddress tx) → wait for registerScript (live) → browser derives and compares → show address + QR + "verified against published keys" check → live tracker: seen in mempool → 1…6 confirmations (from btc-watcher, labelled) → proven on Robinhood Chain → minted (tx link). Caps and current mint headroom shown before the user sends ("This deposit's max is 0.1 BTC while the bridge is unaudited").
- **Withdraw:** amount in sats (or BTC), address (validated for mainnet/testnet prefixes, checksum), fee cap from a live fee estimate (two sources) with min/likely/max, review, burn → status Pending → Paid (with Bitcoin txid link) or Overdue alarm.
- **/reserves:** total sats supply (on-chain), pending withdrawals, attested reserves (age, Bitcoin height), healthy/unhealthy, ratio, the descriptor + xpubs + fingerprints, full UTXO list with explorer links, attestation history chart (from chain events only), custodian roles (not names unless Carynyx publishes them).

---

## 7. Stage 3 — Perps on stocks and BTC, margined in sats

### 7.1 Markets
| Market | Type | Price | PnL unit |
|---|---|---|---|
| BTC-USD | **Inverse** perp, size in USD notional | BTC/USD (V13 + V17) | sats |
| {TICKER}-BTC for each allowlisted Stock Token with a live feed (V6, V14) | **Linear** perp, size in units of the stock token (18-dec raw × uiMultiplier for display) | stockUsd × 1e8 / btcUsd, in sats per token | sats |

Say plainly in docs: a long NVDA-BTC position gains when NVDA rises **against Bitcoin**. With sats margin, a BTC-USD long is "double-BTC" exposure (collateral and position both rise with BTC); the UI shows this on the order ticket.

Markets are listed in `packages/config/src/markets.ts` **and** on-chain (`SableRiskConfig.addMarket` via governor), each with feed addresses from V6/V13/V17 only.

### 7.2 Math (exact; implemented in Solidity, TS `perps-math` and Python `perps-ref`; KAT-locked)
Fixed point: prices in **sats × 1e18 per unit** (stock) or **USD × 1e18 per BTC** (BTC-USD); sizes 1e18; collateral in sats (integer). Rounding: always **against the trader** (towards the pool) — losses round up, gains round down; document every `mulDiv` rounding direction.

- **Linear (stock-BTC):** `pnlSats = size × (exit − entry) / 1e36` for longs (sign-flipped for shorts); notional `= size × mark / 1e36` sats.
- **Inverse (BTC-USD):** size = USD notional × 1e18; `pnlSats(long) = size × 1e8 × (1/entry − 1/exit)` computed as `size × 1e8 × (exit − entry) / (entry × exit)` with 512-bit `mulDiv`; notional in sats `= size × 1e8 / mark`.
- **Fees:** open/close fee = `notionalSats × feeBps / 10,000` ([DEFAULT] 6 bps BTC, 10 bps stocks), plus **skew fee**: extra bps when the trade increases the long/short imbalance (linear in post-trade skew/skewScale, capped [DEFAULT] 20 bps), rebated as a discount (never negative fee) when it reduces skew.
- **Funding (skew-based, continuous):** `rate per second = clamp(k × (OI_long − OI_short) / skewScale, ±maxRate)` in notional terms; cumulative index `F` updated on every interaction and by keepers at least every hour; longs pay shorts when positive. Per position funding owed = `sizeNotional × (F_now − F_entry)`. Funding is **zero-sum between traders**; the pool takes the imbalance side so Σ funding paid = Σ received (invariant P5), any rounding dust goes to the pool. [DEFAULT] k and maxRate in risk.ts.
- **Borrow fee** paid to the pool: per-second rate on notional × utilisation (reserved / pool assets), [DEFAULT] curve in risk.ts.
- **Profit cap & reserve (solvency by construction):** at open, the position's maximum payout is capped at `maxProfitMultiple × collateral` ([DEFAULT] 9× → "up to 10× back"); that amount is **reserved** from pool assets. A trade that would push reserved above `maxUtilisation` ([DEFAULT] 80%) of pool assets is rejected. Therefore the pool can always pay every capped profit (invariant P1).
- **Leverage:** max initial leverage per market ([DEFAULT] BTC 20×, stocks 5×); maintenance margin ratio ([DEFAULT] BTC 1%, stocks 5%) bounded in SableRiskConfig.
- **Equity** = collateral + pnl − fees owed − funding owed − borrow owed. **Liquidatable** iff equity < notional × mmr. Liquidation closes at the oracle price, pays the liquidator `min(liqFeeBps × notional, remaining equity)` ([DEFAULT] 50 bps), rest to the pool; negative equity is bad debt absorbed by the pool's **insurance tranche** (a share of fees, section 7.6) first, then pool assets; recorded in an event and on /pool.
- **Liquidation price** displayed = solved from the same formulas (TS `perps-math`), KAT-checked.

### 7.3 Oracle (`SableOracle`)
- Adapter per market: primary (Chainlink, V6/V13) + secondary (V17). Price used = primary if |primary − secondary| ≤ `maxDeviationBps` ([DEFAULT] 100 BTC / 150 stocks); else the market goes **close-only** (event `OracleDivergence`). Single-source markets (V17 failed) run with half OI cap.
- **Staleness:** primary `updatedAt` older than `heartbeat + grace` (from V13/V15 data) → stale → **close-only** for that market; closes and liquidations use the last good price only while within `maxCloseStaleness` ([DEFAULT] 1 h for BTC); beyond that the market freezes (no closes, no liquidations — a frozen market is safer than wrong prices; funds stay; documented).
- **Market hours (stocks):** a calendar contract/struct (weekly session windows + governor-maintained holiday list from the exchange calendar, sourced) — outside sessions: **close-only**, no new positions, liquidations paused unless price updates continue (V15). On session open: first price may gap; **price band**: an execution whose price moved > `gapBandBps` vs last close is executed only after 2 consecutive fresh rounds [DEFAULT].
- **Sequencer:** V16 uptime check; after downtime ends, grace period ([DEFAULT] 1 h) close-only.
- **Circuit breakers:** per-update move > `maxMoveBps` ([DEFAULT] 10% BTC, 20% stocks) → close-only until governor clears or N fresh rounds confirm; corporate action (uiMultiplier changed, V29) → close-only; OI caps per market and per side; global pool utilisation cap; per-block notional cap per account (anti-manipulation).
- **Two-step orders (no oracle front-running):** `requestOrder(...)` stores the order with `requestTime` and `acceptablePrice`; `executeOrder(id)` by any keeper executes only with an oracle round whose `updatedAt > requestTime` and within `maxExecutionDelay` ([DEFAULT] 2 min); price outside `acceptablePrice` → order cancelled, collateral returned, execution fee to keeper. If V13 shows a pull-oracle (Data Streams-style) is available, use signed reports submitted by the keeper with the same `> requestTime` rule [VERIFY].

### 7.4 Contracts
**`SablePool`** — LP pool in SableSats. `deposit(sats)` → shares at NAV; NAV = assets + unrealised trader losses − unrealised trader gains (capped) computed from OI aggregates at the latest oracle prices (aggregate entry-price accumulators per market/side, the standard sum-of-entry method; KAT-checked). Withdrawals via **epoch queue**: request → claimable after `lpCooldown` ([DEFAULT] 48 h) at NAV then, only up to unreserved assets; prevents LPs exiting ahead of known losses. Deposit/withdraw fees [DEFAULT] 0. LP shares are a plain ERC-20 ("sLP"). Pool can't be drained by admin (invariant P7).

**`SablePerps`** — margin accounts (one per wallet; inherits PqGuard), collateral = SableSats only (v1). Functions: `depositCollateral`, `withdrawCollateral` (rules of 4.2), `requestOrder(market, isLong, sizeDelta, collateralDelta, acceptablePrice, executionFee, kind)` (kinds: market increase, market decrease; limit/stop/TP/SL as **optional phase** with the same two-step execution), `cancelOrder`, `executeOrder` (keeper), `liquidate(account, market)` (anyone), `pokeFunding(market)` (anyone), views for positions, equity, liquidation price.

**`SableRiskConfig`** — every [DEFAULT] parameter stored with **hard on-chain bounds** (e.g. maxLeverage ≤ 50×, mmr ≥ 0.5%, maxProfitMultiple ≤ 20, fees ≤ 100 bps, maxUtilisation ≤ 90%); setters callable only by SableGovernor; every change emits old/new.

**`FeeCollector`** (core side) — receives the protocol share of trading fees in sats: split [DEFAULT] 60% LP (stays in pool), 10% insurance tranche, 30% protocol → FeeCollector. FeeCollector has one function: `release()` sends its balance to a `recipient` address set at deploy and changeable only via governor. The recipient will be the token-side SableFeeRouter (section 14). Core never knows what $SABLE is.

### 7.5 Keepers (Railway "keepers")
- Watch `OrderRequested`; wait for a fresh round; simulate; execute; resubmit on stuck tx with fee bump; nonce manager.
- Liquidation scanner: every block, compute equity for positions near threshold (indexer + on-chain verify via view), liquidate.
- Funding pokes hourly per market; market-hours transitions; reports on /status (keeper balance, last execution latency, queue depth).
- Keepers are permissionless; Sablehold runs one; docs explain how anyone can run one (open-source, env names only).
- Keeper EOA keys are hot and ECDSA — docs: a quantum attacker could steal keeper gas money, never user funds.

### 7.6 Stage 3 UI (/trade, /pool, /portfolio)
- **/trade:** market switcher (BTC-USD, stock-BTC list with logos generated from tickers — no issuer logos), price chart from **indexer-recorded oracle rounds** (no third-party chart data), price in sats and USD, market status pill (Open / Close-only: reason / Frozen), funding rate (live), OI long/short vs caps, order ticket (side, collateral in sats, leverage slider with max per market, size, liquidation price, fees incl. skew fee, max profit cap shown as "max payout n sats", acceptable price), "double-BTC exposure" note on BTC-USD longs, "priced against BTC" note on stocks. Positions table with PnL in sats (and ≈ USD), close/partial close, add/remove collateral, liquidation distance bar. Order lifecycle stepper: Requested → Waiting for fresh price → Executed / Cancelled (reason).
- **/pool:** NAV per share, assets, reserved, utilisation, realised history only (fees earned, funding, trader PnL, bad debt — by period, from events), deposit, withdrawal queue with unlock time. Big honest note: "LPs are the counterparty. When traders win, the pool loses."
- **/portfolio:** wallet, vault, margin, LP, pending bridge items, all in sats with USD secondary.
- Quantum mode panel on the margin account (create/rotate key reuses the vault key UI with the perps contract context; the key meter shows margin-key usage).

---

## 8. Governance — SableGovernor (two signatures + time)
- Proposals: `propose(target, callData)` by the multisig (Safe if V11 confirms, else audited 2-of-3 multisig contract) → `queue(id, guardianLeaf, guardianSig)` requires a WOTS+ signature over `govDigest` from the **guardian root** (a WOTS+ tree held by a different person than the multisig signers, on a different device) → executable after `timelock` ([DEFAULT] 48 h; bridge unpause 24 h) → `execute`. Cancel by multisig or guardian at any time.
- Guardian root rotation itself is a proposal signed by old and new guardian trees (Q rotate pattern).
- Targets allowed: SableRiskConfig setters, SableOracle adapter/calendar updates, SableBridge cap/limit/unpause/minConf, ReserveLedger reserve scripts, FeeCollector recipient, market add/close-only. **Not allowed (enforced by a target/selector allowlist fixed at deploy):** anything touching SableVault (it has no admin), token balances, minting.
- /contracts shows a live "who can change what" table, pending proposals with ETA and decoded calldata.

---

## 9. Contract tests (Foundry)

All Appendix Q tests (Q8) run unchanged against SableVault (and against PqGuard through SablePerps margin quantum mode with the margin digests). Plus:

**Bitcoin (relay + bridge)**
- Unit: header parse, double-SHA256, target decode/encode (compact ⇄ target round-trip incl. negative/overflow cases rejected), retarget computation against **real mainnet retarget boundaries** from `kat/btc.json` (at least 5 historical epochs incl. clamped ones), median-time-past, chainwork, reorg to heavier chain, rejection of lighter fork, insufficient work, wrong nBits, broken link, signet flag hard-off in mainnet build.
- Merkle: real mainnet blocks (single-tx block, odd tx counts, last-tx duplication case, large block) from KAT; 64-byte tx rejection; wrong index; proof length bounds.
- Tx parse: legacy, segwit-stripped, many inputs/outputs, varint edges (0xfd/0xfe/0xff), malformed truncations → revert cleanly.
- Bridge: every revert path; caps; token-bucket refill math at exact boundaries (`vm.warp`); queue + mintQueued; over-cap marking; double-prove same output → revert; reserve unhealthy → queue; overdue withdrawal → mint stops; pause scope (mint/request blocked; prove still records; burn by user impossible while paused; payouts provable while paused); pause auto-expiry; governor-only unpause.
- **Invariants (B):** (B1) `totalSupply == Σ minted − Σ burned` and every mint maps 1:1 to a unique proven (txid, vout); (B2) minted per rolling window ≤ limit; (B3) no address other than SableBridge ever mints/burns; (B4) no deposit ever minted twice; (B5) paused ⇒ no mint and no new request; (B6) a Paid withdrawal never reverts to Pending.
- Fuzz: random headers/mutations never accepted unless valid; random tx bytes never crash with out-of-gas loops (bounded parsing); random amounts vs caps.

**Perps + pool**
- Unit for every function, error and event; math KATs from `kat/perps.json` (pnl linear/inverse, fees, skew fee, funding accrual over time, borrow fee, liquidation price, NAV) — Solidity, TS and Python agree **exactly** (integer results).
- **Invariants (handler-based, ≥ 512 runs × depth 128, random price paths incl. gaps, stale periods, market-hours transitions):**
  - (P1) **Solvency:** `sats.balanceOf(perps) + sats.balanceOf(pool) ≥ Σ trader collateral + Σ max-payout reserves owed + LP-claimable` — i.e. every capped profit and every collateral can be paid at any time.
  - (P2) reserved ≤ maxUtilisation × pool assets after every successful open.
  - (P3) OI ≤ caps per market and side.
  - (P4) a position is liquidatable iff equity < maintenance; liquidation never possible above it; never leaves the position open below it after a successful liquidate.
  - (P5) Σ funding paid == Σ funding received + pool imbalance share (exact accounting, dust to pool).
  - (P6) only the owner (or keeper executing the owner's request, or a liquidator when liquidatable) changes a position.
  - (P7) no governor call sequence lowers any trader collateral or LP share balance directly.
  - (P8) LP NAV changes only via trader PnL, fees, funding imbalance, borrow fees, bad debt (ledger reconciliation).
  - (P9) close-only and frozen states block exactly the actions they should.
- Adversarial: oracle returning 0/negative/huge; round with `answeredInRound < roundId`; stale; diverging secondary; sequencer down; same-block request/execute (must fail); keeper executing with an older round (must fail); sandwich of LP deposit around a large trader loss (cooldown neutralises); griefing with dust orders (min size, execution fee); reentrancy via token hooks (SableSats has none, but test with a hooked mock collateral in test only).
- **Fork tests** on 4663: read the real BTC/USD and ≥ 2 stock feeds (V13, V6), run open/close/liquidate on fork with real feed values and `vm.warp` over a weekend to exercise market-hours logic; spot-desk quotes against real pools (V18/V19); vault with real Stock Tokens (V5/V7/V20).
- Gas: snapshot + report for proveDeposit (various tx sizes), submitHeaders (1/10/100), executeOrder, liquidate, withdrawCollateral with WOTS+, SLH-DSA verify (V27) → `docs/measurements.json`.
- Slither (no unexplained high/medium), solhint, `forge fmt --check`. Coverage ≥ 95% lines/branches on SableVault, WotsVerifier, BtcHeaderRelay, SableBridge, SablePerps, SablePool, SableOracle.
- Optional: Halmos symbolic checks of token-bucket math, compact-target decode, and liquidation predicate.

---

## 10. Known-answer tests (the cross-language lock)
1. **WOTS+ / digests / proof vectors:** exactly as Q10 with `sablehold` seed strings, plus the margin and governor digests from 4.4 in `kat/digests.json`.
2. **`kat/btc.json`:** written by `packages/btc-ref/gen_kat.py` from **real Bitcoin mainnet data** fetched once from two sources (V22) and frozen with source + fetch date: ≥ 5 retarget boundaries (prev epoch first/last header, new nBits), ≥ 20 consecutive headers around a boundary, ≥ 6 blocks with Merkle proofs for chosen tx indexes (first, last, odd-count duplication), ≥ 10 raw transactions of mixed types with parsed outputs, and synthetic negative cases (bit flips, wrong nBits, 64-byte tx). Python ref written from section 6.2 + Bitcoin's public spec only, before the TS/Solidity code.
3. **`kat/perps.json`:** `perps-ref` (Python `decimal` with 80-digit precision, then the documented integer rounding) generates ≥ 300 cases: random and edge (tiny/huge size, entry=exit, price ×100 and ÷100, max leverage, exact maintenance boundary ±1 wei, funding over 1 s / 1 h / 30 days, skew fee both sides). Solidity (via harness), TS `perps-math` and Python must match to the last integer.
4. CI `kat-consistency`: regenerate all, `git diff --exit-code kat/`, run Foundry + Vitest + pytest.

---

## 11. Backend (Railway)

### 11.1 indexer
As Q11.1 for all core contracts (vault, router, keys, relay, registry, bridge, reserve ledger, pool, perps, oracle events, risk config, governor), 64-block provisional window, reorg rollback, idempotent handlers, `reindex`. Tables add: `btc_deposits`, `withdrawals`, `attestations`, `markets`, `oracle_rounds` (for charts), `positions`, `orders`, `liquidations`, `funding`, `pool_epochs`, `proposals`.

### 11.2 btc-watcher
Bitcoin Core (own node on Railway with a volume, pruned is fine for headers + `gettxoutproof` requires `txindex` or block availability — [VERIFY] chosen setup in V22) **and** a second independent source. Tracks: new headers (hands to relayer), payments to registered scripts (mempool + confirmations, for UI), custodian payout txs, reserve UTXOs. Disagreement between sources → alert on /status, no proof submitted.

### 11.3 relayer
One hot EOA: submits headers (batched), `proveDeposit` after minConf, `provePayout`, `mintQueued`, `cancelExit` relays (Q11.3 rules: simulate first, rate limits, fee cap, nonce manager). It can never mint without a valid proof and never move funds.

### 11.4 api (Fastify, zod, rate limits, CORS = web origin, no PII logs)
`GET /v1/status` (all services, RPC + Bitcoin source health, relay/keeper balances, bridge health: reserveHealthy, overdue count, pause state, mint headroom), `GET /v1/accounts/:address`, `GET /v1/bridge/deposits/:address`, `GET /v1/bridge/withdrawals/:address`, `GET /v1/reserves` (UTXO list + attestation + recomputable root), `GET /v1/markets`, `GET /v1/markets/:id/rounds?from&to`, `GET /v1/positions/:address`, `GET /v1/pool`, `GET /v1/spot/quote` (server-side multicall of the quoter — the browser re-checks the chosen route on-chain before signing), `GET /v1/scan/btc/:address`, `POST /v1/relay/cancel` (vault and margin), `GET /healthz`.

### 11.5 keepers, reserves
Sections 7.5 and 6.3. Each service validates env with zod at boot and exposes `/healthz`.

---

## 12. Frontend routes (Next.js App Router on Vercel)

Marketing/docs: full-bleed + top bar. App pages: sidebar shell (13.4). Each page: own metadata, OG image via `next/og` (brand-driven), canonical.

| Route | Stage | Contents |
|---|---|---|
| `/` | 1 | Intro (13.2) → hero → **The hold** (vault story with an interactive "burn a key" toy on a demo tree) → **Two locks, two kinds of maths** (curve vs hash, illustrated; labelled simulations) → **Stocks, priced in sats** (live board from oracles) → **BTC in, sats out** (stage ≥ 2: header-chain animation fed by real recent headers from the indexer) → **Trade against the pool** (stage 3) → **Trust, written down** (the 1.4 table) → CTA |
| `/vault` | 1 | Qcloak vault flows (Q12.1 list: connect, create key, restore, deposit, withdraw, signed-not-confirmed tray, rotate, exit, pending-exit alarm, execute/claim, key meter) |
| `/spot` | 1 | 5.2 |
| `/scan` | 1 | Exposure scanner (Qcloak section 13 rules) |
| `/bridge`, `/reserves` | 2 | 6.5 |
| `/trade`, `/pool` | 3 | 7.6 |
| `/portfolio` | 1 (grows per stage) | 7.6 |
| `/stake` | token | Section 14; hidden until `NEXT_PUBLIC_TOKEN_ADDRESS` is set |
| `/proof` | 1 (+2) | Q12.2 (28 WOTS+ vectors, code hashes, gas) + stage 2: **header check** (fetch 20 recent headers from the user's chosen Bitcoin API in the browser, compare with relay contract's stored best chain) and **bridge vectors** (run 10 BTC KAT Merkle/tx-parse vectors through the relay/bridge view functions via `eth_call`) |
| `/contracts` | 1 | Addresses, Blockscout links, code hashes, "who can change what" (live), governor queue |
| `/offline` | 1 | Single HTML verifier (WOTS+ vectors + BTC vectors + build hashes) with SHA-256 shown |
| `/status` | 1 | 11.4 status |
| `/docs/*` | 1+ | threat-model, trust, signature, vault, margin-quantum-mode, bridge, reserves, perps-math, oracle-and-circuit-breakers, funding, liquidations, pool, governance, verify — each cites `File.sol:LINE` (generated) and ends with "What this does not protect against" |
| `/guides/*` | 1+ | open-a-vault, swap-a-stock, deposit-btc, withdraw-btc, check-reserves, open-a-trade, provide-liquidity, turn-on-quantum-mode, run-a-keeper, verify-the-build |
| `/answers` | 1+ | 12–16 FAQs, 2–4 sentences, each links deeper (incl. "Is the bridge trustless? No." and "Why are stocks priced against BTC?") |
| `/legal` | 1 | Terms, risk notices (perps, custody, Stock Token issuer disclaimer in official linked wording, regional restrictions) |
| `/404` | 1 | An empty hold, door ajar |

Security-relevant reads (vault bitmap, root, exit state, margin quantum state, bridge health, registered script) go **directly to the chain** from the browser via two RPCs; disagreement → warning and signing blocked.

---

## 13. UI / UX (the bar: superbly done)

### 13.1 Identity — "the hold"
- Concept: a keep cut from black stone, lined with sable fur — where Bitcoin rests while it works. Motifs: a monolithic door with a single gold seam, soft fur-like noise texture, Bitcoin headers as engraved lines, hash chains as stitched seams. Original; not a lab, not a cryostat, not a cloak.
- Palette (CSS variables mirrored in brand.ts): `--sable #0a0a0c` (ground) · `--pelt #131317` (surface) · `--stone #1c1c22` (raised) · `--seam #ffffff12` (lines) · `--bone #ece6da` (text) · `--ash #8c877e` (muted) · `--gild #e3b45f` (primary accent: sats, CTAs, the door seam) · `--frost #8fd8e8` (post-quantum / verified) · `--rise #5ed39a` (gains, long) · `--ember #ff5d5d` (losses, short, liquidation, burned keys) · `--lamp #f2c66d` (warnings, countdowns, close-only). Contrast checked AA for every text/background pair (test).
- Type: display **Instrument Serif** (italic for emphasis), UI **Geist**, mono **Geist Mono** (via `next/font`, `display: swap`). Tabular numerals everywhere numbers live.
- Logo: icon-only, flat, minimal — a tall rounded-arch door (the hold) whose single vertical gold seam is broken by a small keyhole notch. SVG in `/public/brand/`; no text in the mark.

### 13.2 Cinematic intro (Framer-style) + Enter
`motion` + WebGL fragment shader (Canvas 2D fallback).
- **0.0–1.0 s:** black; an 80-byte Bitcoin block header (a real recent one from the indexer, else a labelled example) prints in Geist Mono, field by field (version · prev · merkle · time · bits · nonce).
- **1.0–2.4 s:** the header compresses into a gold line; it falls and becomes the seam of a tall stone door rising from below (shader: soft fur-noise on --pelt, a slow rim light).
- **2.4–3.8 s:** counter ticks "1 sat" → "100,000,000 sats = 1 BTC" (true identity, not data); small stock tickers drift past behind frosted glass, each with a "priced in sats" subscript (labelled illustrative unless fed by live oracle data).
- **3.8 s:** wordmark "Sablehold" (Instrument Serif, tracking animates in) + tagline; **Enter** button (magnetic hover, gold seam ring pulse, Enter/Space work, focus-visible).
- **On Enter:** resume AudioContext, play "door", the door opens along the seam and the landing hero slides out of the gap (shared-layout, ≤ 900 ms).
- Return visits (`sessionStorage`): 400 ms fade; "Skip" visible from 0.5 s; "Replay intro" in sidebar/footer. `prefers-reduced-motion`: static frame + Enter. Shader pauses when hidden; DPR ≤ 2; lighter mobile shader.

### 13.3 Web Audio (synthesised, no files)
`lib/audio.ts`, one master gain created after Enter; mute toggle persisted; auto-mute when hidden; peak ≤ −12 dBFS; convolver reverb from a generated 1.6 s impulse (stone room); `useSound(name)`; nodes disconnected after use (tested).
- **Bed:** sine 41 Hz + 61.5 Hz (a low fifth) with slow amplitude LFO, plus filtered brown noise (low-pass 400 Hz) — "inside the keep"; −36 dB.
- **Door (Enter):** 55 Hz sine thump with fast pitch drop + band-passed noise scrape sweeping 200 → 1,200 Hz over 600 ms + reverb tail.
- **Sat (balance tick):** 4 ms click through a 3 kHz band-pass, ±4% pitch, throttled 30/s.
- **Fill (order executed):** two triangle notes (D5 → A5) with soft attack.
- **Burn (key used):** high-passed noise click + sine 660 → 330 Hz, 160 ms.
- **Alarm (liquidation risk / pending exit / bridge unhealthy):** 70 Hz double thump.
- **Confirm (Bitcoin confirmation arrives):** single soft bell (sine + 2.76× partial), one per confirmation, 1…6.

### 13.4 Shell, sidebar, responsiveness
- **Collapsible sidebar** (≥ 1024 px): 264 px ↔ 72 px icon rail; spring; rail tooltips; persisted; shortcut `[`; sections: Trade, Spot, Pool, Bridge, Vault, Portfolio, Reserves, Scan, Proof, Contracts, Status, Docs (stage-gated items hidden). Footer: sound, theme, replay intro, X link. Top bar: chain pill, "Unaudited" badge, "Custodial bridge" badge where relevant, market status pill on /trade, wallet button.
- **Tablet (768–1023):** rail collapsed by default, overlay expand.
- **Mobile (< 768):** bottom tab bar (Trade · Spot · Vault · More) + "More" sheet (drag to dismiss); /trade becomes chart-on-top, ticket as a bottom sheet with large leverage slider; tap targets ≥ 44 px; safe-area insets; numeric keyboards; no horizontal scroll at 320 px.
- Max content width 1,280 px; /trade desktop: chart | ticket, positions below.

### 13.5 Micro-interactions
Spring press; animated counters (sats tick); PnL flashes --rise/--ember; copy → check morph; toasts bottom-center (top on mobile); skeletons; tx steppers (vault, bridge, order) with live states and `navigator.vibrate(8)`; liquidation distance bar breathes amber near threshold; key meter "stitches" a cell when a key burns; Bitcoin confirmations fill as six gold notches.

### 13.6 Copy rules
Calm, precise, short sentences; every claim links to a contract line, /proof, or /reserves; "Unaudited" until audit; "Custodial bridge" always; no hype, no profit talk; all strings in `copy.ts`; written fresh.

---

## 14. $SABLE (token side, outside the core)
- **Token:** standard ERC-20 with `burn()`, fixed supply minted once, no mint authority, no transfer tax, no blacklist, no trading switch. Launch venue chosen by Carynyx (Pons or a Uniswap pool) [VERIFY venue docs]. Allocation numbers: Carynyx decides — `docs/tokenomics.md` left with empty fields; never invent.
- **SableFeeRouter** (the FeeCollector recipient): on `distribute()` splits received sats [DEFAULT 50/50, governor-settable within bounds] into (a) **SableStaking** rewards and (b) **SableBuyback**.
- **SableStaking:** stake $SABLE, earn sats pro-rata (standard reward-per-token accumulator), unstake cooldown [DEFAULT] 7 days; no lockup multipliers; no promised rate. UI shows only realised distributions by period.
- **SableBuyback:** swaps sats → $SABLE through a governor-set route with `minOut` from a TWAP (bounded slippage [DEFAULT] 2%), max amount per call, callable by anyone at most once per hour; bought $SABLE is `burn()`ed; every buyback on /stake with tx links. If no sats→$SABLE route exists, buyback holds and the UI says so.
- **Holder tiers → fee rebates:** core perps charge the full fee (token-agnostic). Weekly, a rebate job computes each account's fees paid (from chain events) and their tier from **time-weighted** $SABLE balance + stake over the week (snapshots each block range from events, not a single snapshot — anti flash-loan), builds a Merkle tree, and posts the root to **SableRebates** (Merkle distributor) funded from the protocol share; users claim sats. Tier thresholds and rebate % are Carynyx's decision (empty in config until set; feature hidden until set). The whole computation is reproducible from a public script; root + inputs published.
- No staking or rebate figure is ever shown as a forward-looking rate.

## 15. `src/config/brand.ts`
~~~ts
export const brand = {
  name: "Sablehold",
  ticker: "$SABLE",
  tagline: "Hold Bitcoin. Trade the world. Keep the keys quiet.",
  domain: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  links: { x: "", github: "", docs: "/docs" },
  logo: { mark: "/brand/sablehold-mark.svg", og: "/brand/og.png" },
  satsToken: { name: "Sable Sats", symbol: "sbSATS", decimals: 0 },
  lpToken: { name: "Sablehold Pool Share", symbol: "sLP" },
  theme: {
    sable: "#0a0a0c", pelt: "#131317", stone: "#1c1c22", bone: "#ece6da", ash: "#8c877e",
    gild: "#e3b45f", frost: "#8fd8e8", rise: "#5ed39a", ember: "#ff5d5d", lamp: "#f2c66d",
    fonts: { display: "Instrument Serif", ui: "Geist", mono: "Geist Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;
~~~
CI fails if the literal "Sablehold" (or "sbSATS") appears in `apps/*/src` outside `config/` and MDX content. Crypto domain tags (`sablehold/v1/...`) are frozen constants, **not** in brand.ts (a rebrand must not change key derivation or digests).

## 16. Environment variables (names only)
- **web (Vercel):** `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_STAGE`, `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_RPC_PRIMARY`, `NEXT_PUBLIC_RPC_SECONDARY`, `NEXT_PUBLIC_ETH_MAINNET_RPC`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, `NEXT_PUBLIC_BTC_NETWORK`, `NEXT_PUBLIC_BTC_EXPLORERS`, `NEXT_PUBLIC_TOKEN_ADDRESS` (optional). Contract addresses come from `deployments/<chainId>.json` bundled at build, not env.
- **Railway shared:** `DATABASE_URL`, `CHAIN_ID`, `RPC_ARCHIVE_URL`, `RPC_FALLBACK_URL`, `START_BLOCK`, `DEPLOYMENTS_JSON`.
- **api:** `CORS_ORIGIN`, `BTC_API_BASE`, `RATE_LIMIT_PER_MIN`.
- **btc-watcher / reserves:** `BITCOIN_RPC_URL`, `BITCOIN_RPC_USER`, `BITCOIN_RPC_PASSWORD`, `BTC_SECOND_SOURCE_URL`, `OPERATOR_PRIVATE_KEY` (registers scripts only), `RESERVES_ATTESTER_KEY`.
- **relayer:** `RELAYER_PRIVATE_KEY`, `RELAY_MAX_FEE_GWEI`, `RELAY_MIN_BALANCE_WEI`. **keepers:** `KEEPER_PRIVATE_KEY`, `KEEPER_MAX_FEE_GWEI`.
- **contracts (local/CI secrets only):** `DEPLOYER_KEYSTORE` / hardware wallet, `GOV_MULTISIG`, `GUARDIAN_ROOT`, `PAUSE_GUARDIANS`, `VAULT_OWNER`, `ROUTER_ADMIN`, `RH_RPC_MAINNET`, `RH_RPC_TESTNET`, `ALCHEMY_API_KEY`.
- **Never in any env:** custodian Bitcoin keys, guardian WOTS+ mnemonic.
- Every service validates env at boot with zod and exits with a clear message.

## 17. Web testing
- **Vitest:** wots (all Q18 items), btc library (KATs, address derivation from xpubs vs fixtures, address validation), perps-math (KATs, liquidation price), digests, config validation (every market has V-sourced feeds; every [DEFAULT] within on-chain bounds), audio node cleanup, number-formatting (sats/BTC/USD, tabular).
- **Playwright e2e** against **anvil fork of Robinhood Chain** + **bitcoind regtest** (CI harness mines blocks, makes deposits, signs payouts with test keys **in tests only**), contracts deployed by the deploy script, e2e-only wallet connector. Projects: **iPhone 14 (390×844, WebKit)**, **Pixel 7 (Chromium)**, **iPad (810×1080)**, **Desktop 1440×900 (Chromium, Firefox, WebKit)**. Specs (one per flow): intro (play/skip/replay/reduced motion/Enter starts audio), sidebar + mobile tab bar + sheet, every vault flow from Q12.1, spot quote → swap (fork, real pool if V18) incl. deviation warning, bridge deposit (address derived & matched, 6 regtest confirmations, proven, minted), over-cap deposit marked, rate-limit queue then mintQueued after warp, withdraw → custody test signer pays → provePayout → Paid, overdue → mint stops → UI red, pause → UI shows paused + what still works, /reserves recompute matches, open/close BTC-USD and a stock-BTC position, two-step order cancelled on acceptablePrice, market-hours close-only over a simulated weekend, liquidation by keeper, pool deposit + withdrawal queue, margin quantum mode withdraw + exit, /proof 28/28 + header check + bridge vectors, /offline file with network blocked, /status, link crawler over docs/guides/answers.
- Visual regression snapshots per key screen per viewport.
- **Lighthouse CI** (mobile): Performance ≥ 90 on /, /spot, /docs; ≥ 80 on /trade; Accessibility ≥ 95; Best Practices ≥ 95; SEO ≥ 90. Budgets: first-load JS ≤ 220 KB gzip on marketing pages, ≤ 350 KB on /trade; LCP ≤ 2.5 s; CLS ≤ 0.05; INP ≤ 200 ms.
- **axe-core:** zero serious/critical on every route; full keyboard path through vault, bridge and order ticket; screen-reader labels for key meter, confirmations, liquidation bar.
- Security headers: CSP (no `unsafe-eval`; workers allowed), HSTS, frame-ancestors none, referrer-policy, permissions-policy.

## 18. Build phases (finish each with tests green and a note in `docs/phases.md`)
**Stage 1**
1. Verification pass V1–V5, V11, V13–V20, V30 (log everything).
2. Python WOTS+ ref + KATs → TS `@sablehold/wots` → WotsVerifier (Q19 phases 2–4).
3. PqGuard refactor + SableVault + Router + EcdsaVerifier + Keys (Appendix Q suite unchanged and green).
4. Fork tests (V5, V7, V12, V20); testnet deploy; build hashes.
5. Indexer + api + relayer (cancelExit) on Railway staging.
6. Web foundation: config, tokens, fonts, shell, sidebar, mobile nav, wallet, audio.
7. Intro + landing (stage-1 sections).
8. /vault, /spot, /scan, /proof, /contracts, /offline, /status, /portfolio (stage-1 scope).
9. Docs/guides/answers (stage-1 pages); hardening; e2e; Lighthouse; axe → **Stage 1 DoD** → mainnet deploy.

**Stage 2**
10. Verification V21–V25. Python BTC ref + `kat/btc.json` from real mainnet data.
11. TS `@sablehold/btc`; BtcHeaderRelay; DepositRegistry; SableSats; SableBridge; ReserveLedger; governor (section 8) — full suites + invariants B1–B6.
12. btc-watcher, relayer (headers/proofs), reserves job; custody CLI with refusal tests; regtest + signet end-to-end.
13. /bridge, /reserves, /proof header check + bridge vectors, docs (bridge, reserves, trust), guides → **Stage 2 DoD** → mainnet with caps at [DEFAULT] values.

**Stage 3**
14. Verification V26–V29. Python perps ref + `kat/perps.json`.
15. SableOracle, SableRiskConfig, SablePool, SablePerps (with PqGuard margin mode), FeeCollector — suites + invariants P1–P9 + fork tests over real feeds.
16. Keepers; indexer tables; api.
17. /trade, /pool, /portfolio (full), docs (perps-math, oracle, funding, liquidations, pool, margin quantum mode), guides → **Stage 3 DoD** → mainnet with OI caps at [DEFAULT] and markets limited to BTC-USD + markets that passed V14/V15/V28.

**Token (any time after it exists)**
18. SableFeeRouter, SableStaking, SableBuyback, SableRebates + /stake + rebate job.

**Optional**
19. Twin vault with SLH-DSA (only if V27 passes). 20. Limit/stop/TP/SL orders. 21. Reserve UTXO challenge game. 22. Exit/liquidation Watch alerts (opt-in, wallet-signed subscriptions).

## 19. Definition of Done (per stage; all must be true, with evidence)

**Every stage**
- [ ] `docs/verification-log.md` has an entry for every V-item the stage depends on (verified, changed, or deferred with reason).
- [ ] Every number on screen traces to a chain read, a sourced config entry or `measurements.json` (`docs/numbers.md` reviewed list).
- [ ] Banned-words grep, brand-name grep, no `TODO/FIXME/mock/dummy/lorem` in production sources, e2e wallet absent from production bundle, gitleaks clean.
- [ ] Badges: "Unaudited" (until report URL) and "Custodial bridge" (stage ≥ 2) present where required.
- [ ] Intro plays/skips/replays, reduced motion respected, Enter starts audio, mute persists, no audio node leaks; sidebar collapses/persists with `[`; mobile tab bar + sheet; no horizontal scroll at 320 px.
- [ ] Every flow of the stage passes Playwright on all four device projects; Lighthouse and axe targets met; security headers present.
- [ ] Deployed to testnet 46630 and verified on Blockscout; `build-hashes.json` matches; /proof green against it.
- [ ] Slither clean or justified in `docs/slither.md`; no DELEGATECALL/SELFDESTRUCT; coverage ≥ 95% on the stage's core contracts.
- [ ] Each docs page ends with "What this does not protect against"; citations resolve at the current commit.

**Stage 1**
- [ ] Appendix Q DoD items (KAT agreement in Python/TS/Solidity incl. sanity vectors and the Keccak-vs-SHA3 trap; state machine every arrow; invariants I1–I6; fuzz ≥ 10k; gas measured incl. L1 data) all pass for SableVault after the PqGuard refactor.
- [ ] /proof 28/28 in the browser; /offline 28/28 with network blocked.
- [ ] Spot desk: quotes match an independent on-chain quoter call within 0 wei for the chosen route at the same block; swaps on fork with ≥ 2 Stock Tokens (or the reason they're excluded logged); deviation warning test passes; sats line hidden when V13 fails.

**Stage 2**
- [ ] Python/TS/Solidity agree on `kat/btc.json` (real mainnet retargets, headers, Merkle proofs, txs) and all negative cases.
- [ ] Invariants B1–B6 pass (≥ 512 runs × depth 128); 64-byte-tx and wrong-nBits attacks rejected; mainnet build has signet mode hard-off (bytecode test).
- [ ] Regtest e2e: deposit → mint; over-cap; rate-limit queue; reserve-unhealthy stop; withdraw → payout → provePayout; overdue → mint stop; pause scope; auto-expiry; governor unpause with guardian WOTS+ signature + timelock.
- [ ] Signet end-to-end with real hardware signers (2-of-3) documented with txids in `docs/signet-smoke.md`.
- [ ] Custody CLI refuses any unrequested output (tests); no custody key in any env/repo (audit of env lists + gitleaks).
- [ ] /reserves recomputation (total + UTXO root) matches the on-chain attestation in a test.

**Stage 3**
- [ ] Python/TS/Solidity agree exactly on `kat/perps.json` (≥ 300 cases).
- [ ] Invariants P1–P9 pass with adversarial price paths (gaps, staleness, market-hours, divergence, sequencer downtime).
- [ ] Fork tests with real BTC/USD and ≥ 2 stock feeds pass; weekend close-only verified.
- [ ] Keeper executes only with fresh rounds (test); liquidation e2e; pool withdrawal queue e2e; margin quantum mode withdraw + exit e2e (account closed after exit, cannot reopen).
- [ ] Only markets that passed V14/V15 (stocks) and V28 (legal) are enabled on mainnet; record in verification log.

## 20. Deploy
1. **Testnet (46630):** deploy scripts per stage (`script/DeployStage1.s.sol`, `…Stage2`, `…Stage3`, `…Token`) → `deployments/46630.json` → build hashes → Railway staging (api, indexer, btc-watcher [signet], relayer, keepers, reserves, Postgres) → Vercel preview with the stage flag → full e2e + /proof.
2. **Mainnet (4663):** governor multisig (V11) + guardian root from a separate device; pause guardians set; deployer = hardware wallet/keystore. Stage 2 starts with [DEFAULT] caps (0.1 BTC per deposit, 2 BTC/24 h, 10 BTC total) and stays there until an audit report URL is set; stage 3 starts with small OI caps. Publish `deployments/4663.json`, build hashes, descriptor + xpubs on /reserves; set `START_BLOCK`; Railway production; Vercel production on the custom domain.
3. **Smoke tests** with small amounts per stage (vault: key → deposit → withdraw → rotate → exit → cancel; bridge: deposit → mint → withdraw → paid; perps: open → close; liquidity in/out). Tx hashes and Bitcoin txids in `docs/mainnet-smoke.md`.
4. **Audit before promotion:** keep "Unaudited" until a report URL is set. Caps stay at defaults until then. Launch posts drafted in `docs/launch-drafts.md`; nothing posted automatically.

## 21. Legal and honesty
- Sablehold holds user funds (vault, pool, margin) and its bridge is **custodial**. State: unaudited (until it isn't), custody risk, perps can lose all collateral, LPs are counterparties and can lose, oracles can fail, quantum timelines are uncertain.
- Stock Tokens are tokenised debt securities issued by Robinhood Assets (Jersey) Limited, not offered to US persons and restricted in several jurisdictions per the official docs. **Derivatives referencing them may be regulated activity** — stage 3 stock markets need legal review (V28) before mainnet; regional gating per counsel. Show the issuer disclaimer (official wording, linked) wherever Stock Tokens appear; never market them.
- $SABLE: no promise of profit, yield or price; fee-share and buyback are mechanics, shown only as realised history.
- Privacy: no analytics that see wallet or Bitcoin addresses; minimal logs; scan cache 60 s; deposit addresses are public by nature (on Bitcoin) — say so.

## 22. Appendix — reference products (research record, 2026-12-14; do not copy text or assets; never name them in the product)
- **A sats-priced BTC exchange on Robinhood Chain** (public site + docs): BTC deposits to a personal address checked against Bitcoin block headers with a Merkle proof and credited 1 unit = 1 sat; withdrawals burn and pay to bc1q/bc1p; Uniswap v3 pools; coins pairable with sats or stocks (NVDA, TSLA, SPY…); a quantum wallet mode with 256 one-time keys; BTC perps up to 25× margined in sats with an LP pool as counterparty; a holder token with fee share + buyback/burn + fee-back tiers. Its own site showed 5 coins launched and 58 trades at the time read; its listed token/factory addresses did not match DexScreener's records for its ticker — unverified.
- **A Bitcoin Runes market on Robinhood Chain:** Runes etched on Bitcoin, credited after 6 confirmations + proof, held by its bridge custodian, stock-paired markets, batch launches with uniform clearing price and per-wallet caps, a zero-knowledge "early holder" pass, an opt-in hash-based vault with a 7-day recovery timelock.
- **A WOTS+ post-quantum vault** (the Qcloak reference): see Appendix Q's source notes; live on Robinhood Chain and Elysium; unaudited; no token.
- **A post-quantum proof-of-work L1:** every payment carries ML-DSA-65 and SLH-DSA signatures, both checked by every node; token on Robinhood Chain with a planned 2:1 bridge after an outside review. Sablehold takes only the *idea* of two independent signature families.
- Not verified: any of their source code, audits, reserves or user numbers. Market figures in `/workspace/combo-research/NOTES.md` are a dated snapshot and must not appear in the product.

---

# Appendix Q — Post-quantum core (normative; from the Qcloak spec, renamed)

Everything below is the Qcloak specification sections 4–10, with names changed (Qcloak → Sablehold, `qcloak/v1` → `sablehold/v1`, contracts → SableVault / SableVerifierRouter / SableKeys, library → `@sablehold/wots`). Section numbers are prefixed with Q. References to V-items mean the Sablehold verification table (section 2.1), where V1–V12 keep the same meaning. The `SableVault` must be implemented on top of `PqGuard` (section 4.2) without changing any behaviour or KAT result defined here.

## Q4. Encoding conventions (apply everywhere)

- All integers inside hashed byte strings are **big-endian, fixed width**. `u32` = 4 bytes, `u256` = 32 bytes. Addresses inside packed strings are the raw **20 bytes**.
- `‖` means byte concatenation (Solidity `abi.encodePacked` / TS `concatBytes` / Python `b"".join`).
- `H(x)` = Keccak-256 (Ethereum's keccak256, original Keccak padding, not FIPS SHA3-256).
- ASCII tags are UTF-8 bytes with **no** length prefix and **no** terminator.
- Hex in JSON is lowercase, `0x`-prefixed, full width (32-byte values = 64 hex chars).
- These crypto constants are **frozen** at `sablehold/v1` and are not part of brand.ts (a rebrand must not change key derivation).

## Q5. WOTS+ specification (the single shared spec)

This section is implemented identically in three places: `packages/contracts/src/WotsVerifier.sol` (verify only), `packages/wots/src/*.ts` (keygen, sign, verify), `packages/wots-ref/wots_ref.py` (keygen, sign, verify, KAT generator). Section Q10 explains how they are forced to agree.

### Q5.1 Parameters
| Symbol | Value | Meaning |
|---|---|---|
| n | 32 | hash output bytes |
| w | 16 | Winternitz parameter (each digit 4 bits, values 0..15) |
| len1 | 64 | message digits (32 bytes × 2 nibbles) |
| len2 | 3 | checksum digits |
| len | 67 | total chains |
| STEPS | 15 | w − 1 hash steps from secret to chain end |
| H_TREE | 10 | Merkle height |
| LEAVES | 1024 | 2^10 one-time keys per root |
| SIG_BYTES | 2500 | 4 + 32 + 67×32 + 10×32 |

### Q5.2 Address structure ADRS (32 bytes)
| Bytes | Field | Type |
|---|---|---|
| 0..4 | type | u32 |
| 4..8 | leaf | u32 |
| 8..12 | chain | u32 |
| 12..16 | step | u32 |
| 16..20 | height | u32 |
| 20..24 | index | u32 |
| 24..32 | zero | 8 bytes of 0x00 |

As a uint256 (identical in all languages): `ADRS = (type << 224) | (leaf << 192) | (chain << 160) | (step << 128) | (height << 96) | (index << 64)`. Unused fields are 0.

| type | Name | Fields used |
|---|---|---|
| 0 | CHAIN | leaf, chain, step |
| 1 | LEAF_PK | leaf |
| 2 | TREE_NODE | height, index |
| 3 | ROOT | none |
| 4 | SECRET | leaf, chain |

### Q5.3 Seeds
- **Master secret** `M` (32 bytes) = the 256-bit entropy of a 24-word BIP-39 English mnemonic (the entropy itself; **not** the BIP-39 PBKDF2 seed). Generated with `crypto.getRandomValues`. Never leaves the device unencrypted.
- `ctx = u256(chainId) ‖ vault(20 bytes) ‖ u32(epoch)` — 56 bytes. `epoch` starts at 0 and increases by 1 on every rotation.
- `skSeed = H("sablehold/v1/sk-seed" ‖ M ‖ ctx)`
- `pubSeed = H("sablehold/v1/pub-seed" ‖ M ‖ ctx)`
- Same mnemonic ⇒ unrelated trees per chain, per vault, per epoch.

### Q5.4 Hash functions
- Secret chain start: `sk(leaf, c) = H(skSeed ‖ ADRS(type=4, leaf, chain=c))` — 64-byte input.
- Chain step: `F(leaf, c, s, x) = H(pubSeed ‖ ADRS(type=0, leaf, chain=c, step=s) ‖ x)` — 96-byte input, for s in 0..14.
- `chain(x, leaf, c, from, count)`: for `s = from … from+count−1`: `x = F(leaf, c, s, x)`; return x.
- Chain end: `end(leaf, c) = chain(sk(leaf,c), leaf, c, 0, 15)`.
- Leaf public key: `pkLeaf(leaf) = H(pubSeed ‖ ADRS(type=1, leaf) ‖ end(leaf,0) ‖ … ‖ end(leaf,66))` — 2,208-byte input.
- Tree node at height `h` (1..10), index `i`: `node(h,i) = H(pubSeed ‖ ADRS(type=2, height=h, index=i) ‖ node(h−1, 2i) ‖ node(h−1, 2i+1))` — 128-byte input. `node(0, i) = pkLeaf(i)`.
- `merkleRoot = node(10, 0)`.
- **Account root** (what the vault stores): `root = H(pubSeed ‖ ADRS(type=3) ‖ merkleRoot)` — 96-byte input. Committing pubSeed into the root is what lets the signature carry pubSeed safely.

### Q5.5 Base-16 digits and checksum
Given a 32-byte digest `m`:
1. For `j = 0..31`: `d[2j] = m[j] >> 4`, `d[2j+1] = m[j] & 0x0f` (high nibble first).
2. `C = Σ_{i=0..63} (15 − d[i])` (range 0..960).
3. `d[64] = (C >> 8) & 0xf`, `d[65] = (C >> 4) & 0xf`, `d[66] = C & 0xf`.

Mandatory sanity vectors (unit tests in all three languages):
- `m = 0x00…00` → d[0..63] = 0, C = 960 = 0x3C0 → d[64..66] = 3, 12, 0.
- `m = 0xff…ff` → d[0..63] = 15, C = 0 → d[64..66] = 0, 0, 0.
- `m = 0x0123…ef` repeated (bytes 0x01,0x23,0x45,0x67,0x89,0xab,0xcd,0xef ×4) → digits 0,1,2,…,15 repeating; C = 4 × (15+14+…+0) = 480 = 0x1E0 → 1, 14, 0.

### Q5.6 Signing (leaf ℓ, digest m)
1. Compute digits `d[0..66]`.
2. For each chain `c`: `σ_c = chain(sk(ℓ,c), ℓ, c, 0, d[c])` (the value after d[c] steps; d[c] = 0 means the secret itself).
3. Auth path: for `h = 0..9`: `auth[h] = node(h, (ℓ >> h) ^ 1)` (sibling at each level).
4. Signature bytes:

| Offset | Length | Field |
|---|---|---|
| 0 | 4 | ℓ as u32 big-endian |
| 4 | 32 | pubSeed |
| 36 | 2144 | σ_0 … σ_66 (32 bytes each) |
| 2180 | 320 | auth[0] … auth[9] (32 bytes each) |

### Q5.7 Verification (`verify(m, root, ℓ, sig) → bool`)
1. Return false if `sig.length != 2500`, if `ℓ >= 1024`, or if `u32(sig[0..4]) != ℓ`.
2. Read pubSeed; compute digits of `m`.
3. For each chain `c`: `e_c = chain(σ_c, ℓ, c, d[c], 15 − d[c])`.
4. `x = H(pubSeed ‖ ADRS(1, leaf=ℓ) ‖ e_0 ‖ … ‖ e_66)`.
5. `idx = ℓ`; for `h = 0..9`: if `idx & 1 == 0`: `x = H(pubSeed ‖ ADRS(2, height=h+1, index=idx>>1) ‖ x ‖ auth[h])` else `x = H(pubSeed ‖ ADRS(2, height=h+1, index=idx>>1) ‖ auth[h] ‖ x)`; `idx >>= 1`.
6. Return `H(pubSeed ‖ ADRS(3) ‖ x) == root`.
Never revert inside `verify` (malformed input → false); the vault turns false into `BadSignature()`.

### Q5.8 Why one-time (put in /docs/signature in Sablehold's own words)
Revealing step d of a chain lets anyone compute steps d+1…15. One signature is safe because raising any message digit lowers the checksum, which would require an earlier, unrevealed step. Two signatures of different digests under one leaf reveal each chain at the minimum of the two digits, enough to forge digests the attacker can grind for (the recipient is attacker-chosen). Hence: **a leaf must never sign two different digests — on chain or off.**

### Q5.9 Signer discipline (client side, mandatory)
- **Ledger:** IndexedDB store `ledger(rootHex, leaf) → digestHex, signedAt, txHash?`. `signLeaf(leaf, m)`: if an entry exists with a *different* digest → throw `LeafAlreadySignedError`; same digest → return the identical signature; no entry → write the entry **before** returning the signature.
- **Leaf picking:** next leaf = lowest leaf that is unused on chain **and** absent from the ledger.
- **Broadcast-then-failed:** a signature that left the device but never landed stays in the "Signed, not confirmed" tray; the only allowed action is resend the exact same transaction.
- **Restore rule:** after restoring from the mnemonic on a device with no ledger, mark every leaf `≤ highestUsedOnChain + 16` as retired in the local ledger and prompt the user to rotate.
- **Epoch discovery on restore:** derive roots for epoch 0..255 until one equals `rootOf(account)` on chain; if none matches, explain that this mnemonic doesn't control this account's current root.
- **Tree building** runs in a Web Worker: 1,024 × 67 × 15 = 1,029,120 chain hashes + 1,024 secret derivations + 1,024 leaf compressions + 1,023 nodes. Show real progress; persist the 2,047 tree nodes (leaves + internal) encrypted in IndexedDB so signing needs only one leaf's chains.
- **At rest:** encrypt M with AES-256-GCM; key = scrypt(password, salt 16 bytes, N=2^17, r=8, p=1) via `@noble/hashes/scrypt` (no bare PBKDF2). Backup file = JSON `{v:1, kdf:"scrypt", N, r, p, salt, iv, ct, account, chainId, vault}`.

## Q6. Message digests (vault actions)

Tags: `WITHDRAW_TAG = keccak256("sablehold/v1/withdraw")`, `ROTATE_TAG = keccak256("sablehold/v1/rotate")`, `CANCEL_TAG = keccak256("sablehold/v1/cancel")`.

~~~
withdrawDigest = keccak256(abi.encode(WITHDRAW_TAG, block.chainid, address(vault), account, root, token, to, amount, uint256(leaf)))
rotateDigest   = keccak256(abi.encode(ROTATE_TAG,   block.chainid, address(vault), account, oldRoot, newRoot))
cancelDigest   = keccak256(abi.encode(CANCEL_TAG,   block.chainid, address(vault), account, root, uint256(exitNonce)))
~~~
(`abi.encode` = 32-byte padded words. Native ETH token = `address(0)`.) TS uses viem `encodeAbiParameters` with the identical type list; Python uses `eth_abi.encode`. The vault exposes these as public view functions and the KATs include them.

## Q7. Contracts (Foundry, Solidity 0.8.26, optimizer 10,000 runs, `via_ir = false` unless gas measurements justify it, `evm_version` per V3)

Global rules: no proxy, no `delegatecall`, no `selfdestruct`, no `tx.origin`, no upgradeability, no pause. OpenZeppelin Contracts v5 pinned (`SafeERC20`, `ReentrancyGuard`, `IERC20`). CI greps the sources and the deployed bytecode for the DELEGATECALL (0xf4) and SELFDESTRUCT (0xff) opcodes (opcode-aware disassembly, not a naive byte search).

### Q7.1 `IWotsVerifier` / `WotsVerifier`
~~~solidity
interface IWotsVerifier {
    /// Returns true iff sig is a valid WOTS+ signature of digest under root at leaf. Never reverts on bad input.
    function verify(bytes32 digest, bytes32 root, uint32 leaf, bytes calldata sig) external view returns (bool);
    function SIG_BYTES() external pure returns (uint256); // 2500
    function LEAVES() external pure returns (uint256);    // 1024
}
~~~
Implementation notes: a single 96-byte scratch region `[pubSeed | ADRS | x]` reused for every chain step (write ADRS word and x, `keccak256(ptr, 96)`); a 2,208-byte buffer for the leaf compression; Yul inner loops; no dynamic allocation inside loops. Also implements `IKeyedVerifier` (Q7.4) with `key = abi.encode(bytes32 root, uint32 leaf)`.

### Q7.2 `SableVault`
~~~solidity
contract SableVault is ReentrancyGuard {
    // constants
    address public constant NATIVE = address(0);
    uint64  public constant EXIT_DELAY  = 14 days;
    uint64  public constant EXIT_WINDOW = 7 days;
    uint32  public constant LEAVES = 1024;
    uint256 public constant MAX_TOKENS_PER_ACCOUNT = 32;
    bytes32 public constant WITHDRAW_TAG = keccak256("sablehold/v1/withdraw");
    bytes32 public constant ROTATE_TAG   = keccak256("sablehold/v1/rotate");
    bytes32 public constant CANCEL_TAG   = keccak256("sablehold/v1/cancel");

    // immutables
    IWotsVerifier public immutable verifier;   // never read from the router
    address       public immutable owner;      // may only call sweepSurplus

    struct Exit { address to; uint64 nonce; uint64 unlockAt; uint64 expiresAt; } // pending iff unlockAt != 0

    mapping(address => bytes32) public rootOf;              // account => current root (0 = none)
    mapping(bytes32 => address) public rootOwner;           // root => the one account that ever registered it
    mapping(bytes32 => bool)    public rootRetired;         // retired roots can never be used again
    mapping(address => bool)    public closed;              // set by executeExit; closed accounts can't set a root or deposit
    mapping(bytes32 => uint256[4]) internal _used;          // 1024-bit used-leaf bitmap per root
    mapping(address => mapping(address => uint256)) public balanceOf; // account => token => amount
    mapping(address => address[]) internal _tokensOf;       // tokens with non-zero balance (≤ 32)
    mapping(address => mapping(address => uint256)) internal _tokenSlot; // index+1 in _tokensOf
    mapping(address => uint256) public totalHeld;           // token => sum of all balances
    mapping(address => Exit)    public pendingExit;
    mapping(address => uint64)  public exitNonce;           // last issued nonce per account
}
~~~

**Events**
~~~solidity
event RootSet(address indexed account, bytes32 indexed root);
event RootRotated(address indexed account, bytes32 indexed oldRoot, bytes32 indexed newRoot);
event RootRetired(address indexed account, bytes32 indexed root);
event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action); // 1 withdraw, 2 rotate-old, 3 rotate-new, 4 cancel
event Deposited(address indexed account, address indexed token, uint256 amount);
event Withdrawn(address indexed account, address indexed token, address to, uint256 amount, uint32 leaf);
event ExitRequested(address indexed account, uint64 indexed nonce, address to, uint64 unlockAt, uint64 expiresAt);
event ExitCancelled(address indexed account, uint64 indexed nonce, uint32 leaf, bool wasPending);
event ExitExecuted(address indexed account, uint64 indexed nonce, address to);
event ExitTransfer(address indexed account, address indexed token, address to, uint256 amount, bool ok);
event ClosedClaim(address indexed account, address indexed token, address to, uint256 amount);
event SurplusSwept(address indexed token, address to, uint256 amount);
~~~

**Errors**
`ZeroRoot()`, `RootAlreadySet()`, `RootUnavailable(bytes32 root)`, `NoRoot()`, `AccountClosed()`, `AccountNotClosed()`, `LeafOutOfRange(uint32 leaf)`, `KeyAlreadyUsed(bytes32 root, uint32 leaf)`, `BadSignature()`, `ZeroAmount()`, `ZeroAddress()`, `InsufficientBalance(uint256 have, uint256 want)`, `NothingReceived()`, `TooManyTokens()`, `NoPendingExit()`, `ExitLocked(uint64 unlockAt)`, `ExitExpired(uint64 expiresAt)`, `NativeTransferFailed()`, `NotOwner()`, `NoSurplus()`.

**Functions (exact behaviour)**

| Function | Caller | Checks (in order) | Effects |
|---|---|---|---|
| `setRoot(bytes32 r)` | account | r≠0; !closed; rootOf==0; rootOwner[r]==0 and !rootRetired[r] | rootOf=r; rootOwner[r]=account; `RootSet` |
| `rotateRoot(bytes32 newRoot, uint32 oldLeaf, bytes oldSig, uint32 newLeaf, bytes newSig)` | account | rootOf≠0; newRoot≠0; rootOwner[newRoot]==0 and !retired; d=rotateDigest(old,new); _consume(old, oldLeaf, d, oldSig, 2); _consume(newRoot, newLeaf, d, newSig, 3) | rootRetired[old]=true; rootOf=newRoot; rootOwner[newRoot]=account; if pending exit: delete it and emit `ExitCancelled(nonce, oldLeaf, true)`; `RootRotated`, `RootRetired` |
| `deposit(address token, uint256 amount)` | account | token≠0; amount>0; rootOf≠0; !closed | pull with SafeERC20; credited = balanceAfter − balanceBefore; credited>0 else `NothingReceived`; add to token set (≤32 else `TooManyTokens`); balance, totalHeld; `Deposited` |
| `depositNative()` payable / `receive()` | account | msg.value>0; rootOf≠0; !closed | credit NATIVE; `Deposited` |
| `withdraw(address token, address to, uint256 amount, uint32 leaf, bytes sig)` | account | to≠0; amount>0; rootOf≠0; balance≥amount; d=withdrawDigest(...); _consume(root, leaf, d, sig, 1) | debit; totalHeld−=; remove from set if 0; transfer (SafeERC20 / call); `Withdrawn` |
| `requestExit(address to)` | account | to≠0; rootOf≠0; !closed | nonce = ++exitNonce; pendingExit = {to, nonce, now+14d, now+21d} (replaces any previous); `ExitRequested` |
| `cancelExit(address account, uint64 nonce, uint32 leaf, bytes sig)` | **anyone** | rootOf[account]≠0; d=cancelDigest(account, root, nonce); _consume(root, leaf, d, sig, 4) | wasPending = pending.unlockAt≠0 && pending.nonce==nonce; if so delete; `ExitCancelled(…, wasPending)` (leaf is burned either way) |
| `executeExit()` | account | pending.unlockAt≠0 else `NoPendingExit`; now ≥ unlockAt else `ExitLocked`; now < expiresAt else `ExitExpired` | delete pending; closed=true; retire root (`RootRetired`); rootOf=0; for each token in set: try transfer full balance to `to` (ERC-20 via low-level call that tolerates no-return tokens; native via call with all gas); on success debit and emit `ExitTransfer(ok=true)`, on failure keep the balance and emit `ExitTransfer(ok=false)`; `ExitExecuted` |
| `claimClosed(address token, address to)` | closed account | closed else `AccountNotClosed`; balance>0 | debit and transfer (reverts on failure, can be retried later); `ClosedClaim` |
| `sweepSurplus(address token, address to)` | owner | msg.sender==owner; surplus = actualBalance − totalHeld[token] > 0 | transfer surplus; `SurplusSwept` |

Internal `_consume(bytes32 root, uint32 leaf, bytes32 d, bytes calldata sig, uint8 action)`: `leaf < 1024` else `LeafOutOfRange`; if bit set → `KeyAlreadyUsed(root, leaf)`; set bit; `verifier.verify(d, root, leaf, sig)` else `BadSignature` (reverting undoes the bit); `KeyUsed(root, leaf, action)`.

Views: `isUsed(bytes32 root, uint32 leaf)`, `usedBitmap(bytes32 root, uint256 word)` (word 0..3), `usedCount(bytes32 root)` (popcount), `tokensOf(address)`, `withdrawDigest(account, token, to, amount, leaf)` (uses current rootOf[account]), `rotateDigest(account, oldRoot, newRoot)`, `cancelDigest(account, nonce)`, `exitState(address) returns (uint8 state, Exit memory e)` where state 0 NONE, 1 LOCKED, 2 OPEN, 3 EXPIRED.

Design notes the docs must explain:
- **Why exits are whole-account and close the account:** if an exit only moved one token and then let the wallet set a fresh root, a wallet-only attacker who got one exit through could register *their own* tree and drain everything else instantly. Closing the account after any executed exit removes that path. A legitimate user who lost their key file simply opens a new vault from a new address.
- **Why deposits are self-only (no depositFor):** stops anyone from filling an account's 32 token slots with junk tokens that could break exits.
- **Why `cancelExit` is open to anyone:** the one-time signature *is* the authorization, so a relay or any friend's wallet can submit it without the owner's gas or wallet.
- **Fee-on-transfer tokens** are credited what arrived. **Rebasing tokens** are unsupported (warned in UI). Stock Tokens keep a static raw balance; the multiplier is display-only, so raw accounting stays exact.
- **Exit spam:** each new request restarts the clock; each cancel spends one leaf. The guidance is to fast-withdraw to a new address rather than cancel forever.

### Q7.3 Exit state machine
~~~
NONE --requestExit--> LOCKED (unlockAt = t+14d, expiresAt = t+21d)
LOCKED --requestExit--> LOCKED (new nonce, clock restarts)
LOCKED --cancelExit(nonce matches)--> NONE
LOCKED --rotateRoot--> NONE
LOCKED --time ≥ unlockAt--> OPEN
OPEN --executeExit--> CLOSED (account closed, root retired)
OPEN --cancelExit / rotateRoot--> NONE
OPEN --requestExit--> LOCKED (new nonce, clock restarts)
OPEN --time ≥ expiresAt--> EXPIRED (behaves as NONE; requestExit allowed)
any --cancelExit(stale nonce)--> unchanged, leaf burned
CLOSED: only claimClosed allowed
~~~
Unit-test every arrow and every non-arrow (forbidden transitions revert with the named error). Use `vm.warp` at exactly `unlockAt − 1`, `unlockAt`, `expiresAt − 1`, `expiresAt`.

### Q7.4 `SableVerifierRouter`, `EcdsaVerifier`
~~~solidity
interface IKeyedVerifier { function verify(bytes32 digest, bytes calldata key, bytes calldata sig) external view returns (bool); }
contract SableVerifierRouter {
    address public admin; address public pendingAdmin;
    mapping(uint8 => address) public verifiers;        // 1 = ECDSA, 2 = WOTS+
    event VerifierSet(uint8 indexed scheme, address impl);
    event AdminTransferStarted(address indexed to);
    event AdminTransferred(address indexed from, address indexed to);
    function setVerifier(uint8 scheme, address impl) external;     // admin only; impl may be 0 to remove
    function transferAdmin(address to) external;                    // admin only; two-step
    function acceptAdmin() external;                                // pendingAdmin only
    function verify(uint8 scheme, bytes32 digest, bytes calldata key, bytes calldata sig) external view returns (bool); // false if unset
}
~~~
`EcdsaVerifier`: `key = abi.encode(address signer)`, 65-byte `r‖s‖v`, rejects high-s and v∉{27,28}, uses `ecrecover`. The **vault never touches the router**; /contracts and /proof show both the router's admin-changeable state and the vault's immutable `verifier()` side by side.

### Q7.5 `SableKeys` (public directory)
`announce(bytes32 root)` stores `latestAnnounced[msg.sender]` and emits `RootAnnounced(account, root)` so other apps can discover a user's post-quantum root. Informational only; the vault never reads it. (No on-chain entropy contract: key material is generated only from the device CSPRNG; docs explain why.)

### Q7.6 Deployment script
`script/Deploy.s.sol` deploys WotsVerifier → EcdsaVerifier → Router (admin = `ROUTER_ADMIN`, sets schemes 1 and 2) → SableVault(verifier, owner = `VAULT_OWNER`) → SableKeys; writes `deployments/<chainId>.json` (addresses, deploy tx, block, compiler settings, git commit). `script/BuildHashes.ts` reads `eth_getCode` at a recorded block, computes keccak256 per address, compares with `forge` artifacts (masking immutable references via the artifact's `immutableReferences`), writes `docs/build-hashes.json`.

## Q8. Contract tests (Foundry)
- **Unit:** every function × every revert, every event with exact args (`vm.expectEmit`).
- **WOTS KATs:** load `kat/wots.json` (section Q10) via `vm.readFile` + `vm.parseJson`; every valid vector verifies; every corrupted vector fails; intermediate values (digits, root) match through test-only harness functions.
- **Fuzz (≥ 10,000 runs each):** random single-bit flips anywhere in a valid signature → false; random lengths ≠ 2500 → false; leaf ≥ 1024 → false; random digests signed by the TS signer via `vm.ffi` (`node packages/wots/bin/sign.mjs`) → true; amounts/recipients/tokens on withdraw.
- **Invariants (handler-based, ≥ 256 runs × depth 64):** (I1) a (root, leaf) is consumed at most once; (I2) for every token: Σ balances == totalHeld ≤ actual holdings; (I3) no owner call sequence lowers any balance; (I4) a closed account never regains a root; (I5) a root has at most one rootOwner ever; (I6) an executed exit nonce never pays twice.
- **Adversarial:** reentrant ERC-20 (hook on transfer), reentrant ETH recipient, no-return-value token (USDT-style), fee-on-transfer token, token that reverts on transfer (exit must still close and emit ok=false), 32-token limit, forced ETH via selfdestruct-from-another-contract (counts as surplus).
- **Gas:** `forge snapshot` plus a gas report for verify (best/average/worst digit patterns: all-0 digest = most verify work, all-f = least), withdraw, rotate, cancel; written to `docs/measurements.json` with commit hash.
- **Fork tests** (`--fork-url $RH_RPC_MAINNET`, chain 4663): deposit/withdraw/exit with real WETH, USDG and ≥ 2 Stock Tokens (V5, V7); `eth_estimateGas` via `cast` against the fork to capture Arbitrum's L1 data component (V12).
- **Static analysis:** Slither (no unexplained high/medium), `forge fmt --check`, solhint. Optional: Halmos symbolic test of `_consume` bit logic.
- Coverage ≥ 95% lines/branches on `SableVault` and `WotsVerifier` (`forge coverage`).

## Q9. TypeScript library `@sablehold/wots`
Exports: `digits(m)`, `adrs(fields)`, `deriveSeeds(M, chainId, vault, epoch)`, `buildTree(seeds, onProgress)` → `{root, merkleRoot, pubSeed, nodes}`, `sign(tree, skSeed, leaf, m)` (pure), `createSigner({tree, skSeed, ledger})` (enforces Q5.9), `verify(m, root, leaf, sig)`, `withdrawDigest/rotateDigest/cancelDigest(...)`, `mnemonic.generate/toEntropy/fromEntropy` (@scure/bip39 English), `vault.encrypt/decrypt` (scrypt + AES-GCM via WebCrypto). Works in browser, Web Worker and Node 22. Vitest suites mirror every Foundry KAT and sanity vector. Bundle the worker with Next.js's native `new Worker(new URL(...), {type:"module"})` pattern.

## Q10. Known-answer tests (the cross-language lock)
1. `packages/wots-ref/wots_ref.py` is written **from section Q5 only**, without looking at the TS code (do it first, in its own commit).
2. `python packages/wots-ref/gen_kat.py` writes `kat/wots.json` deterministically from fixed public seeds: `M_i = keccak256("sablehold kat master " ‖ u32(i))` for i = 0..2, chainId ∈ {4663, 46630}, vault `0x00000000000000000000000000000000000000c1`, epoch ∈ {0, 1}. For each: `skSeed`, `pubSeed`, `merkleRoot`, `root`, 6 chosen leaves {0, 1, 511, 512, 1022, 1023} with `pkLeaf`, and signatures over digests {0x00…00, 0xff…ff, 0x0123…ef pattern, keccak256("sablehold kat digest " ‖ u32(k))}, plus the digit arrays.
3. `kat/proof-vectors.json`: exactly **28** vectors for /proof — 14 valid + 14 copies with one byte changed (flip the lowest bit) at: leaf header byte 3, pubSeed byte 0, pubSeed byte 31, chain 0 byte 0, chain 10 byte 17, chain 33 byte 5, chain 63 byte 31, checksum chain 64 byte 0, checksum chain 66 byte 31, auth level 0 byte 0, auth level 4 byte 9, auth level 9 byte 31, the digest byte 0, the expected root byte 31. Each row has `{no, corruption, expected, digest, root, leaf, sig}`. Seed string is public and documented as guarding nothing.
4. `kat/digests.json`: withdraw/rotate/cancel digests for fixed inputs computed in Python (`eth_abi`) — checked by Foundry (calling the vault's view functions on a local deploy at a fixed address via `vm.etch`/chainid cheat) and Vitest (viem).
5. CI job `kat-consistency`: regenerate KATs and fail if `git diff --exit-code kat/` is non-empty; run Foundry + Vitest + pytest against them. Any change to the spec must change all three implementations and the KATs in one PR.


---
_End of Sablehold build prompt v1. Source notes: /workspace/combo-research/NOTES.md; PQ core derived from /workspace/qcloak-robinhood-chain-build-prompt.md._
