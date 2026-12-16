# Product

<!-- impeccable:product-schema 1 -->

Written with impeccable `init` in its headless fallback: the launcher was not run and no interview was
possible, so facts come from the repository (`packages/config/src/brand.ts`, `copy-*.ts`,
`docs/spec/build-prompt.md`, `deployments/4663.json`, `packages/wots/src/constants.ts`) and from the
owner's messages relayed to this session. Inferred facts are marked *(inferred)*.

## Platform

web

## Users

- **BTC holders who count in sats.** They keep a meaningful amount of BTC, think of prices and fees in sats,
  and want to put BTC to work without converting to dollars. Job: hold BTC on Robinhood Chain under keys they
  control, and understand exactly who could move it. *(inferred from copy and spec)*
- **Token creators.** Want to launch a token whose curve, fees and graduation pool are all in BTC, through
  Pons, while staying the creator of record. Job: name, ticker, sign once, get listed.
- **Traders.** Want long/short BTC exposure margined in sats (cbBTC, 8 decimals) so PnL stays in sats. Job:
  open and close positions with two-step orders against fresh oracle rounds; watch margin and funding.
- **Liquidity providers.** Want to fund the pool that is the counterparty to every trade and see realised
  history only. Job: deposit/withdraw cbBTC, read NAV and reserved amounts.
- **Verifiers** (often the same people, before trusting funds). Job: check contract addresses, code hashes,
  signature vectors, key exposure, reserves, status. *(inferred: the Verify group is a first-class nav group)*

## Product Purpose

Sablehood builds BTC-denominated capital markets on Robinhood Chain (chain id 4663): every product uses BTC
as its unit and sats as its count. Success: a BTC holder can launch, hold, trade or provide liquidity without
leaving BTC as the unit of account, and can check every claim the product makes against the chain.

Fixed home lead (owner): "Building BTC-denominated capital markets on Robinhood Chain." with
"Post-quantum vaults, BTC-paired liquidity and sats-margined derivatives."

## Positioning

What a neighbouring product could not truthfully copy:
- **One unit across products.** Launch curves are priced in BTC, the vault holds BTC, perps margin and PnL
  are in sats, the pool counts in sats. 1 BTC = 100,000,000 sats is the product's grammar, not a footnote.
- **Two-signature vault with a post-quantum key.** A withdrawal needs the wallet signature and one unused
  WOTS+ hash key (Keccak-256 chains, W = 16, 67 chains, from a Merkle tree of 1,024 one-time keys, tree
  height 10). A wallet-only exit waits 14 days in public and can be cancelled by anyone holding an unused key.
- **Checkable by construction.** Deployed addresses and blocks are bundled with the build; code hashes,
  signature vectors and key-exposure scans run in the browser; reads come from two RPCs and signing stops
  when they disagree.

## Operating Context

- Desktop at a desk with a block explorer open (`robinhoodchain.blockscout.com`) beside the app; phone for
  checking positions and vault state. *(inferred)*
- Wallet connection via RainbowKit/wagmi; reads from two RPCs; prices from oracle rounds.
- Rituals: comparing an address in the app with the explorer; reading a deploy block; counting sats.

## Capabilities and Constraints

Product surfaces and their state on chain 4663 (from `deployments/4663.json`):

| Surface | Route | Contract(s) | State |
|---|---|---|---|
| Launch | `/launch` | LaunchRegistry `0xADF1…f436`, block 138,504,324; launches go through Pons | Deployed |
| Hold (Vault) | `/vault` | SableVault `0xD4f9…7745`, block 138,547,079; SableKeys, WotsVerifier | Deployed |
| Trade | `/trade` | SablePerps `0x85aE…896A`, block 138,614,318; SableOracle, SableRiskConfig | Deployed; BTC-USD market awaiting governance listing (`markets.ts`: `enabled: false`, feeds not yet verified) |
| Provide | `/pool` | SablePool `0x813B…D433`, block 138,614,257 | Deployed, takes deposits |
| Bridge | `/bridge` | SableBridge (predicted address only) | Coming soon; custodial (2-of-3 signer set) |
| Verify | `/scan`, `/proof`, `/contracts`, `/status`, offline verifier | — | Live tools |
| Docs | `/docs`, `/guides`, `/answers`, `/legal` | — | Read |

Constraints:
- All user-facing text lives in `packages/config` copy files.
- Never: "Unaudited" wording, warning-style callouts, or the words unhackable, military-grade, guaranteed,
  risk-free, trustless bridge, insured, passive income, APY guaranteed.
- No fabricated numbers. Chainlink feed addresses are **not** verified in this build (`primaryFeed: null`);
  do not display any.
- Fonts self-hosted from npm (`@fontsource*`); no font CDN at runtime.
- No network access to image hosts at build time; no stock photography.

## Brand Commitments

- Name **Sablehood**, ticker `$SABLE`, sats token `sbSATS`, LP token `sLP`, collateral `cbBTC`.
- Mark: the arched door ("the hold") in `apps/web/public/brand/sablehood-mark.svg`.
- **Black and lime `#c6ff3d`**: the owner's choice; must stay recognisable. Dark only.
- Voice (from copy headers): calm, precise, short sentences, no profit talk, says what it trusts.
- Owner judgement on v2 and v3: "clearly AI-generated: the fonts, the UI and the animations." Every other
  visual decision is open.

## Evidence on Hand

- Contract addresses, deploy transactions and blocks: `deployments/4663.json` (verifiable on
  robinhoodchain.blockscout.com).
- Bitcoin genesis block header and hash: `apps/web/src/lib/btcHeader.ts` (public chain data, block 0,
  2009-01-03 18:15:05 UTC).
- WOTS+ parameters: `packages/wots/src/constants.ts` (construction per RFC 8391).
- Bitcoin whitepaper (Satoshi Nakamoto, 2008; MIT licence) for quotation with citation.
- The sat identity: 1 BTC = 100,000,000 sats.
- Absent, and not to be invented: users, volumes, TVL, prices, testimonials, audit reports, partner logos,
  verified oracle feed addresses.

## Product Principles

1. BTC is the unit everywhere; show sats as integers.
2. Every claim on a page can be checked from that page (address, block, source).
3. Say who can take the money and what limits them, plainly.
4. Show the real state, including "not yet", without alarm.

## Accessibility & Inclusion

WCAG 2.2 AA contrast; keyboard and focus throughout; `prefers-reduced-motion` honoured; e2e a11y suite
(`apps/web/e2e/a11y.spec.ts`, axe) already in the repo.

## Surface modes (recorded here for the redesign; impeccable stores mode per surface brief)

| Surface | Mode | Why |
|---|---|---|
| `/` home | Persuade | Visitor decides whether to trust and try the product |
| `/launch`, `/vault`, `/trade`, `/pool`, `/bridge`, `/portfolio`, `/spot`, `/stake` | Operate | Visitor completes a task with funds |
| `/scan`, `/proof`, `/contracts`, `/status` | Operate | Tools: run a check, read a result |
| `/docs`, `/guides`, `/answers`, `/legal` | Read | Visitor understands something |
