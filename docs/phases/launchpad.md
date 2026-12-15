# Phase: token launchpad on Pons (`wave4/launchpad`)

Date: 2026-12-15. Branch `wave4/launchpad` (from `claude/nifty-cannon-bps2pn` at f2b5cf5).

**Update 2026-12-15 (branch `claude/nifty-cannon-bps2pn`): every launch is paired with BTC, and the launchpad is
the main product.** See "BTC pairing" below. `/` now leads with the launchpad, and Launch is first in the navigation.

The app gains `/launch` and `/launch/<token>`. They are a front door to **Pons**, a third-party token
launchpad on Robinhood Chain (https://docs.ponsfamily.com/v2). Pons stays the launchpad. The app adds one
small contract, `LaunchRegistry`, so it can list **only** the tokens launched through its own page.

## What Pons is (as far as it could be checked)

Everything below comes from Pons' own docs, read through a third-party capture, and from the verified
contract sources in a third-party archive. See `docs/verification-log.md`, items L1 to L6. None of it was
read from the chain in this build.

- **v2 launch.** One call to `PonsV2LaunchFactory.launchToken(TokenParams, launchConfigId, pairToken)`, paying
  `launchFee()` as value. This mints a fixed supply to a per-launch constant-product bonding curve
  (`PonsV2BondingCurve`). The curve uses a "phantom" quote reserve. Part of the supply,
  `supply * phantom / (phantom + threshold)`, is held back for the pool.
- **Graduation.** The curve sells out when its real quote reserve reaches `graduationThreshold`. The factory
  then moves the reserves into a full-range Uniswap v4 position, locked permanently. The phase is read from
  `getLaunchedToken(token).phase`: 0 curve, 1 swept, 2 pool created, 3 rescued.
- **Creator.** The factory records `deployer = msg.sender`. The exception is a launch through the factory's single
  trusted forwarder, `PonsV2LaunchAndBuy`, which passes its own caller through. `creatorFeeRecipient` defaults
  to the deployer. The deployer record never changes. The fee recipient can be handed over.
- **Fees.** A trade fee (`curveFeeBps` on the curve, `hookFeeBps` in the pool) is split between the protocol and
  the creator. There is also an optional creator tax, capped by `maxCreatorTaxBps()`. Third-party sources disagree
  on the numbers, so the app reads them all live.
- **No referrer or partner field.** `TokenParams` has none, and no contract has an attribution hook. Pons' docs
  list `contact@ponsfamily.com` for partnership questions.
- **No quote function.** Pons documents the quote arithmetic instead. `apps/web/src/lib/launch/math.ts`
  reproduces it in the same integer order.
- **Audits.** Pons' docs say three reviews are in progress and none has closed. The risk note treats Pons v2 as
  unaudited.
- **Testnet.** Pons publishes no test-network addresses.

## Attribution design: why a registry

The owner's requirement is that only tokens launched on Pons through this site appear on it. Here are the
three options, in the order the brief ranks them:

1. **Pons' own referrer or partner parameter: not available.** Pons has no such field, so there is nothing
   to read back on chain.
2. **A registry that checks the creator on chain: chosen.** The user launches on Pons from their own
   wallet, so Pons records them as creator and they keep every creator right and fee. In the same flow, right
   after the launch confirms, the page asks for a second small transaction: `LaunchRegistry.register(token)`.
   At call time the registry checks Pons' contracts:
   - the factory has a record for `token` (`exists`, `token` matches, `curve` non-zero). The registry is bound to
     one factory address at deploy, so a forged factory cannot vouch for a token;
   - `record.deployer == msg.sender`. That is the immutable launcher, not the transferable fee recipient, so nobody
     can list someone else's token, and a fee-recipient handover does not move listing rights;
   - the curve agrees: `curve.token() == token` and `curve.factory() == factory`;
   - the launch is fresh: `block.timestamp <= curve.launchedAt() + registrationWindow`, fixed at deploy and capped
     at 1 day. Old Pons tokens cannot be pulled in later.
3. **A registry keyed by transaction hash, checked by an indexer: rejected.** It is weaker than option 2 and needs
   a backend in the trust path.

What the registry cannot do, stated plainly: a contract cannot tell which website built a transaction. A
creator who launched on Pons directly and then called `register` by hand inside the window would be listed.
The checks make that a deliberate act by the token's own creator, minutes after launch. They never let anyone
list somebody else's token, and they never let anyone list an old token.

The registry has no owner, admin, upgrade, pause or delisting. It holds no funds and never launches. Routing
the launch through our own contract was rejected because Pons would then record our contract as the creator.

## BTC pairing

Pons v2 lets a launch be priced in any ERC-20 that Pons' owner has approved
(`approvedPairTokens(address)`, with per-asset `pairTokenEconomics(address)`). This app pairs every launch with
one asset: **cbBTC** (`0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4`, `PONS[4663].btcPair`, [VERIFY] L7). Buyers pay
in cbBTC, the curve raises cbBTC, the graduated pool is a cbBTC pool, and creator fees arrive in cbBTC.

- **Contract.** `LaunchRegistry` takes an immutable, nonzero `pairToken`. `register` reverts with
  `WrongPairToken(token, pairToken, expected)` unless Pons' record for the token carries that pair token. ETH-paired
  launches and launches in any other asset are never listed. There is still no owner, admin, upgrade or pause.
  The registry narrows Pons' list to one asset; it cannot approve an asset.
- **Launch.** The form always passes `pairToken = btc`. The web app has no ETH option. The terms snapshot reads
  `approvedPairTokens(btc)`, `pairTokenEconomics(btc)` and the token's own `symbol()` / `decimals()` through
  both RPCs. Signing is enabled only when Pons approves the asset, the economics are nonzero, the economics
  decimals equal the token's, the registry is bound to the same factory and pair token, a launch config is enabled,
  and `canLaunch(wallet)` is true. Otherwise the page says: "Pons has not approved BTC as a pair asset yet;
  launches open when it does." `expectedEconomics` is `previewLaunchEconomics(configId, btc)`.
- **Value and first buy.** The transaction value is `launchFee()` only (native coin). A first buy is paid in cbBTC
  through `PonsV2LaunchAndBuy`. The router pulls it from the wallet with `safeTransferFrom` (Pons docs,
  "Launching and buying in one transaction"; archived `PonsV2LaunchAndBuy.sol` lines 139 to 166), so the page first
  asks for `cbBTC.approve(router, buy)` and then calls `launchAndBuy(..., btc, buy, minOut, wallet, [])` with
  `value = launchFee`.
- **Token page.** A buy calls `cbBTC.approve(curve, amount)` first, then `curve.buy(amount, minOut, wallet)` with
  no value (Pons docs, "Buying and selling"). Sells are unchanged. Every quote-side amount (balance, fees, refund,
  sell output, raised, threshold, price) uses the quote asset's decimals, read live. Nothing assumes 8 or 18.
  Price is computed as `spotPriceX18` and shown to four significant digits, because one token of an 18-decimal,
  billion-supply launch is worth far less than one satoshi. The old "curves priced in other assets are not traded"
  limitation is gone.

## What was built

| Path | What |
|---|---|
| `packages/contracts/src/launch/LaunchRegistry.sol` | The registry described above. Views: `launchCount`, `launchAt`, `launches(offset, limit)`, `isRegistered`, `entryOf`. |
| `packages/contracts/src/launch/IPonsV2.sol` | Minimal Pons interfaces: `getLaunchedToken` with the exact `LaunchedToken` layout, and curve `token` / `factory` / `launchedAt`. |
| `packages/contracts/script/DeployLaunchRegistry.s.sol` | Env `PONS_FACTORY`, `BTC_PAIR_TOKEN`, `REGISTRATION_WINDOW_SECONDS` (all required, no defaults). Pre-flights the factory (code present, decodable empty record) and the BTC token (code present; Pons' approval is logged, not required). Writes `deployments/<chainId>.launch.json`. |
| `packages/contracts/test/launch/*` | 25 forge tests, including two 10,000-run fuzzes (only the launcher can register; only the BTC pair is listed). The Pons stand-in is test-only and implements the ABI the registry reads, plus Pons' deployer and forwarder semantics. |
| `packages/abi/src/generated/{LaunchRegistry,IPonsV2LaunchFactory,IPonsV2BondingCurve}.ts` | Regenerated with `pnpm --filter @sablehood/abi gen`. Additive only. |
| `packages/config/src/pons.ts` | `PONS[chainId]`: factory, router and token-page base as `Sourced`, all `verified: false` (L1, L2). `LAUNCH_DEFAULTS` holds UI starting values: tolerance 1%, max 20%, page size 12. |
| `packages/config/src/copy-launch.ts` | All UI text for the two pages. |
| `apps/web/src/lib/launch/abi.ts` | Pons ABI fragments, written from Pons' docs. |
| `apps/web/src/lib/launch/math.ts` | `quoteBuy` (fees off the input, snipe-tax cap, clamp-and-refund at the reserved allocation), `quoteSell`, `withTolerance`, `progressBps` (token side), `spotPrice`, `reservedFor`. |
| `apps/web/src/lib/launch/params.ts` | Form validation against Pons' metadata caps (64/16/512/2048/256 bytes) and the live creator-tax cap; `buildTokenParams` (creator fee recipient is always the launching wallet; economics pinned); random CREATE2 salt; `findTokenLaunched` (receipt → token). |
| `apps/web/src/lib/launch/availability.ts` | The gate. A Pons call is allowed only when every Pons address is verified and a `LaunchRegistry` is in `deployments/<chainId>.json`. |
| `apps/web/src/lib/launch/reads.ts` | Dual-read snapshots: launch terms (fee, first enabled config, economics digest, creator-tax cap, `canLaunch`, router wiring, registry wiring, balance), the listed launches (newest first, paged), and the token view (record, metadata, curve state, wallet balances, snipe tax). |
| `apps/web/src/features/launch/*` | `LaunchWorkspace`: risk note, live terms, form, two-step stepper with resume, and the launch list. `TokenWorkspace`: identity, curve progress, spot price, buy/sell with quotes and tolerance, and links to Pons and the explorer. |
| `apps/web/src/app/(app)/launch/**` | Routes, stage 1. Nav entry "Launch" and `IconLaunch` (additive). |
| `apps/web/test/launch.test.ts` | 18 vitest units: math, form, receipt decode, availability gate, route and copy. |

## Launch flow

1. The page reads terms from Pons through both RPCs at one block. Signing is enabled only when the two RPCs
   agree, the registry is bound to the configured factory, Pons has an enabled config, and
   `canLaunch(wallet)` is true.
2. **Launch on Pons.** With no first buy, the wallet calls `factory.launchToken(params, configId, ETH)` with
   `value = launchFee`. With a first buy, it calls `PonsV2LaunchAndBuy.launchAndBuy(...)` with
   `value = launchFee + buy`. That path is offered only when `factory.launchForwarder()` equals the configured
   router; Pons still records the wallet as creator. `creatorFeeRecipient` is always the wallet.
   `expectedEconomics` pins the terms shown.
3. The page takes the token address from the factory's `TokenLaunched` log in the receipt and keeps it in
   local storage, per chain and wallet, so a closed tab can resume.
4. **List on the app.** The wallet calls `LaunchRegistry.register(token)`. When it confirms, the page goes to
   `/launch/<token>`. If the window has closed, the step shows as failed and explains why. The token still
   trades on Pons.

## Token page

The token page shows only registered tokens. For anything else it shows "not on the launch list". Progress is
`sold / (supply − reserved)`, read from the curve on the token side. Price is `quoteReserve / tokenReserve`,
display only. Buy and sell quotes use Pons' documented arithmetic, including the opening-seconds tax for the
connected wallet. Sells approve the curve first. Once the phase moves past "curve", trading points to Pons.
Curves priced in other assets are shown, but this page does not trade them.

## Honest states

- On 4663 today the Pons and cbBTC config flags are still `verified: false` (sign-off pending, step 3 below), so
  `/`, `/launch` and `/launch/<token>` render "Launching is not available on this network yet". They show the
  factory, router and BTC token addresses they would use, with source links. No Pons address is called.
- Once open, if Pons ever withdraws approval of BTC or zeroes its economics, the launch form shows "Pons has not
  approved BTC as a pair asset yet; launches open when it does" and signing stays off.
- On 46630, Pons has no deployment, so the pages say so.
- Every Pons number on screen (fee, trade fee, threshold, supply, tax cap, progress, price) is a live read.

## To go live on 4663

1. ~~Run the L1 and L7 checks.~~ Done on 2026-12-15. All passed; see `docs/verification-log.md`. Pons approves
   cbBTC with economics (4718282, 11795705, 8).
2. ~~Deploy the registry.~~ Done on 2026-12-15 by the owner's session (L8):
   `PONS_FACTORY=0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e BTC_PAIR_TOKEN=0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4 REGISTRATION_WINDOW_SECONDS=86400 forge script script/DeployLaunchRegistry.s.sol --offline --rpc-url $RPC --broadcast --private-key $KEY`.
   The registry is at `0xADF1562f67CC93C9C74f62d6185E1a93f458f436` (block 138504324). It is recorded in
   `deployments/4663.launch.json` and merged into `deployments/4663.json`.
3. **Open.** Owner sign-off: set `verified: true` and `asOf: "2026-12-15"` on `factory`, `launchAndBuy` and
   `btcPair` in `packages/config/src/pons.ts`. Until then the pages show "not available on this network yet".
   The automated session was not allowed to flip these flags.
4. Launch once on mainnet from `/` or `/launch` and register it. This completes L3. Confirm one Pons token page
   URL in a browser (L2) to show the "View on Pons" link.

## Commands run

Wave 1 (ETH-era launchpad). For the BTC-pairing update, see the commit messages and the final report of
`claude/nifty-cannon-bps2pn`.

```
forge test --offline --match-path 'test/launch/*'   # 18 passed (incl. fuzz 10,000 runs)
pnpm --filter @sablehood/abi gen && pnpm --filter @sablehood/abi gen:check   # 48 ABIs up to date
pnpm --filter @sablehood/web typecheck              # clean
pnpm --filter @sablehood/web test                   # 20 files, 263 tests passed
pnpm --filter @sablehood/web check:src              # clean
pnpm --filter @sablehood/web build                  # /launch static, /launch/[token] dynamic
node scripts/check-repo.mjs                         # OK
```
