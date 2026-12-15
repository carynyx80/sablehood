# Phase: web foundation (`apps/web`)

Branch `wave1/web`. This is the web app's foundation: shell, identity, intro, sound, honest data
paths, docs, and seams that later phases wire to deployed contracts. Nothing is deployed and no
[VERIFY] value is confirmed yet, so every chain-backed surface shows an honest empty or
"not deployed" state. No numbers are invented.

## What was built

**Stack.** Next.js 15.5 (App Router) · React 19 · TypeScript strict · Tailwind v4 · motion 12 ·
wagmi 2 + RainbowKit 2 + viem 2 · MDX (`@next/mdx` + remark-gfm) · zod (`zod/v4-mini` on the client).
Deploys to Vercel as is (`outputFileTracingRoot` is the repo root, so the workspace config package is traced).

**Foundation**
- `@sablehood/web` depends on `@sablehood/config` (workspace). `src/config/` is the only place app code
  imports brand, copy, chains, tokens, risk and sources from.
- Fonts with `next/font`: Instrument Serif (local woff2 from @fontsource, OFL text in `src/fonts/`),
  Geist and Geist Mono (`geist` package). Tabular numerals on every number (`.tnum`).
- Palette (13.1) as Tailwind v4 `@theme` tokens in `globals.css`, mirrored from `brand.theme`. A unit
  test fails if the two drift.
- Security headers (`next.config.mjs`): CSP without `unsafe-eval` in production (`frame-ancestors 'none'`,
  `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`), HSTS (2 years, preload), `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, COOP.
- Stage gating (`src/lib/stage.ts`): `NEXT_PUBLIC_STAGE` 1–3. Routes above the stage call `notFound()`
  and disappear from every nav. `/stake` needs `NEXT_PUBLIC_TOKEN_ADDRESS`.
- Env validation (`src/lib/env.ts`): every section-16 name, blank treated as unset, readable errors.
- Deployments (`src/lib/deployments.ts`): `scripts/bundle-deployments.mjs` bundles repo-root
  `deployments/<chainId>.json` into `src/generated/` at `predev`/`prebuild`. Missing file → "Not deployed
  on this network yet".
- Wallets: wagmi + RainbowKit for 4663 / 46630, RPC from env else config (marked unverified in /status).
  WalletConnect only with `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`; otherwise injected wallets.
- Dual reads (`src/lib/dualRead.ts`): both RPCs read at the lower head; results are `agree`,
  `disagree`, `single` or `unavailable`. `canSign()` is true only for `agree`.

**Identity.** `public/brand/sablehood-mark.svg` (original arch door, gold seam broken by a keyhole
notch, no text), `app/icon.svg`, `apple-icon` and `/og` (next/og, edge). `pageMeta()` gives every
page a title, description, canonical URL and OG image.

**Intro (13.2).** Header print (labelled "Example · Bitcoin genesis block header, height 0"; a live
header can be passed as `header`) → gold line → door rises (WebGL fragment shader with fur noise and
rim light; Canvas 2D fallback; DPR ≤ 2; lighter on small screens; pauses when hidden) → sats counter →
wordmark, tagline, Enter (magnetic hover, seam ring, Enter/Space, focus-visible) → door opens. Skip
from 0.5 s, Escape skips. Same session: 400 ms fade. Replay intro in sidebar, More sheet and footer.
Reduced motion: static frame with Enter.

**Sound (13.3).** `src/lib/audio.ts` synthesises bed, door, sat, fill, burn, alarm, confirm. No context
until Enter; master gain at −12 dBFS behind a limiter; 1.6 s generated stereo impulse; mute persisted
(`sound:muted`); auto-mute and suspend while hidden; every voice disconnects all its nodes when its
last source ends. `useSound(name)` and `useSoundControls()` in `components/providers/SoundProvider.tsx`.

**Shell (13.4/13.5).** Sidebar 264 ↔ 72 px spring, rail tooltips, persisted (`shell:sidebar`, applied
before paint), `[` shortcut (ignored while typing); tablet overlay; phone bottom tab bar (first three
enabled of Trade · Spot · Vault · Portfolio · Scan, plus More) with a draggable More sheet. Top bar:
chain pill, Unaudited badge (until `brand.audit.reportUrl`), Custodial bridge badge on BTC routes,
wallet button. Safe-area insets; tap targets ≥ 44 px; no horizontal scroll at 320 px (tested).

**Pages.** `/` · `/spot` · `/scan` · `/contracts` · `/status` · `/portfolio` · `/docs` + 14 docs ·
`/guides` + 10 guides · `/answers` (16) · `/legal` · 404. Seams: `/vault` `/proof` `/offline`
`/bridge` `/reserves` `/trade` `/pool` `/stake`.

## Commands

From `apps/web` (after `pnpm install` at the root):

| Command | What |
| --- | --- |
| `pnpm dev` | dev server |
| `pnpm build && pnpm start` | production build and server |
| `pnpm typecheck` | `tsc --noEmit` (src, tests, e2e) |
| `pnpm test` | Vitest unit tests |
| `pnpm e2e` | Playwright against `next start` on port 3100 (build first) |
| `E2E_PROJECTS=desktop-chromium pnpm e2e` | one project |
| `pnpm screenshots` | writes `docs/screenshots/*.png` at DPR 2 (server must be running on 3100) |
| `pnpm check:src` | brand-literal, banned-word and placeholder checks |

## Results (this run)

- `pnpm typecheck`: clean.
- `pnpm test`: **91 passed / 0 failed** (format 13, stage + env + nav 13, audio cleanup 13, spot maths
  and calldata 15, contrast + header + deployments + scan + dual reads 37).
- `packages/config` tests: 4 passed.
- `pnpm check:src`: 131 files clean.
- `pnpm e2e` (Chromium 1243; WebKit and Firefox are not installed in this environment):

| Project | Engine used | Passed | Failed | Skipped by design |
| --- | --- | --- | --- | --- |
| iphone-14 | Chromium emulating iPhone 14 (WebKit missing) | 26 | 0 | 52 |
| pixel-7 | Chromium | 50 | 0 | 28 |
| ipad (810×1080) | Chromium (WebKit missing) | 10 | 0 | 68 |
| desktop-chromium (1440×900) | Chromium | 59 | 0 | 19 |
| desktop-firefox | not run: Firefox not installed | – | – | – |
| desktop-webkit | not run: WebKit not installed | – | – | – |

Skips are per-device scoping (phone-only, tablet-only, run-once crawler and axe on two projects).
The config adds the Firefox and WebKit projects automatically when those browsers exist.

Specs: `intro` (play, Enter starts sound, keyboard, Skip, fade on return, Replay from landing and app,
reduced motion), `shell` (collapse button and `[`, persistence, tooltips, tablet overlay, tab bar,
More sheet drag-to-dismiss, badges), `layout` (no horizontal scroll at 320 px on 17 routes, stage-1
404s for gated routes, headers), `links` (crawler over docs, guides, answers, legal), `a11y` (axe:
zero serious/critical on every stage-1 route and the intro dialog), `pages` (honest empty states).

## Bundle sizes (First Load JS, production build)

| Route | First Load |
| --- | --- |
| shared by all | 105 kB |
| `/` | 188 kB |
| `/docs`, `/docs/*`, `/guides`, `/guides/*`, `/answers`, `/legal` | 108 kB |
| seam routes (`/vault`, `/proof`, `/offline`, …) | 124 kB |
| `/contracts` | 161 kB |
| `/status` | 173 kB |
| `/scan` | 276 kB |
| `/spot` | 289 kB |
| `/portfolio` | 388 kB (wagmi + RainbowKit account UI) |

## Seams for the wiring agent

Each seam is a client component at `src/features/<name>/<Name>Workspace.tsx` that the route already
renders with `deployment={getDeployment()}`. Replace the body (currently `<SeamPanel/>`, which shows the
flow and the not-deployed state) with the real workspace. Keep the export names.

| Component | Props | Contracts it expects (`<NAME>_CONTRACTS`) | Gate |
| --- | --- | --- | --- |
| `VaultWorkspace` | `{ deployment: Deployment \| null }` | SableVault, WotsVerifier, SableKeys | 1 |
| `ProofWorkspace` | same | WotsVerifier, SableVault, SableVerifierRouter | 1 |
| `OfflineWorkspace` | same | (none: offline file) | 1 |
| `BridgeWorkspace` | same | BtcHeaderRelay, DepositRegistry, SableBridge, SableSats | 2 |
| `ReservesWorkspace` | same | ReserveLedger, SableSats, SableBridge | 2 |
| `TradeWorkspace` | same | SablePerps, SableOracle, SableRiskConfig, SablePool | 3 |
| `PoolWorkspace` | same | SablePool, SablePerps | 3 |
| `StakeWorkspace` | same | SableStaking, SableBuyback, SableFeeRouter | token |

Building blocks ready for them:

- `dualRead(read, sources)` / `canSign(result)` / `defaultSources()` — `src/lib/dualRead.ts`.
- `KeyMeter({ used: ReadonlySet<number>, recent?, total = 1024, label? })` and
  `leavesFromBitmap(words: bigint[])` — `components/ui/KeyMeter.tsx`.
- `ConfirmationNotches({ count, of = 6, sound = true })`, `Stepper({ steps: Step[], label, orientation })`,
  `LiquidationBar({ distanceBps, warnBps = 1000, scaleBps = 5000 })`, `NotDeployed({ contracts })`,
  `CopyButton({ value, label? })`, `Skeleton`, `useToast()`, `Badge`, `Callout`, `SourceTag`.
- `useSound("burn" | "confirm" | "fill" | "alarm" | "sat" | "door")`.
- Spot: `src/lib/spot/{math,quote,swap}.ts`. Venues go in `packages/config/src/dex.ts` (`DEX[chainId]`,
  every address a `Sourced` value; the desk refuses to quote until they and the token allowlist are verified).
- Prices: `src/lib/oracle.ts` (`boardInputs`, `validRound`, `satsPerToken`); the landing board fills in
  once the allowlist and the BTC/USD feed are verified.
- Intro live header: render `<Intro header={{ hex, height }} />` once an API supplies one.

## Known gaps

- WebKit and Firefox runs were not possible here; iPhone and iPad layouts were exercised in Chromium.
- `script-src` keeps `'unsafe-inline'` for Next's inline bootstrap and the sidebar pre-paint script; a
  nonce-based CSP needs middleware and dynamic rendering.
- No light theme toggle. The stage-2 header-chain animation is not built.
- `/portfolio` is the heaviest route (388 kB) because it loads the wallet account UI eagerly.

## Follow-up

- The `/vault`, `/proof` and `/offline` seams are wired to the stage-1 contracts; see `docs/phases/web-vault.md`.
