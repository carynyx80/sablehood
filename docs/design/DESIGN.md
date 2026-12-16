# Sablehood design system: "Underprint and register"

Replaces `docs/design/direction.md` (v3) and the look before it. Read with `docs/design/PRODUCT.md` (product
truth, modes per surface) and `docs/design/audit.md` (why the old look read as generated).

Skills that produced this, in their roles: `web-design-orchestrator` (plan-execution step), `impeccable`
(`init`, `new-work` + `new-work-world`, `craft-floor`, `mode-persuade`, `mode-operate`, `typeset`,
`colorize`, `animate`, `layout`), `design-taste-frontend` (fintech/software rules: sharp radius, no violet,
no scroll reveals, a hero entrance plus one or two moments, equal edges, one section per screen on the home
page), `redesign-existing-projects` (audit first), `typography-agent`, `color-palette-agent`, `gsap-agent`
with `gsap-core` / `gsap-timeline` / `gsap-scrolltrigger` / `gsap-react`, `react-bits-agent`,
`uiverse-ui-motion`, Anthropic `frontend-design`.

Process note: impeccable's launcher (`scripts/impeccable`) was not run, by instruction, so `concept-seed`
did not roll and no decision page was served. Per the skill's "Launcher unavailable" fallback, the world
below was derived by hand from steps 1 to 3 of `new-work-world.md`, and the direction contract records
`seed: none (unavailable)`. The taste kit's deal scripts were not run either (they build static HTML in
their own kit); its rules are applied by hand and named where they bind.

---

## 1. The world, and why it fits this content

### Derivation (impeccable new-work-world, steps 1 and 2)

**Mechanism in one sentence:** every Sablehood product counts in one unit (1 BTC = 100,000,000 sats), and
every claim it makes points at a record you can check (a contract, a block, a header, a hash).

**Audience scene:** BTC holders who already think in sats, at a desk with a block explorer open beside the
app, often at night; on a phone to check a position or a pending vault exit. They read hex, block heights
and addresses fluently and distrust marketing.

**Cultural home:** Bitcoin's own records and the older world of money it argues with: printed currency,
ledgers, registers, standards documents.

**The rut (kept out of the list):** the dark crypto dashboard with a neon accent, glowing candles and a
gradient hero (the category default, and the look v2/v3 drifted into), and its predictable opposite, the
cream editorial fintech page with a serif display. The literal reading of the name (sable fur, a dark keep,
the door) was the original spec's "the hold"; it keeps the door mark and gets no other candidate.

**Seven candidates, by resonance** (material family in brackets):

1. **Banknote underprint and denomination** (security print). Vivid flat underprint ink with dark ink over
   it; a denomination stated in numerals and words; serial numbers; microtext rules. Carries "one unit,
   counted exactly". Looks like: flat saturated field, black ink, very large numerals, fine rules.
2. **The bank register / passbook** (stationery, ledger). Ruled columns, right-aligned figures, a running
   balance, stamped dates, double entry. Carries sats as integers and "when traders win, the pool loses"
   (a T-account). Looks like: column rhythm, tabular numerals, rules not boxes.
3. **The 80-byte block header** (data record). Fixed fields with fixed byte widths: version 4, previous hash
   32, Merkle root 32, time 4, bits 4, nonce 4. Carries "checkable by construction". Looks like: a record
   whose field widths are the layout.
4. **Bitcoin whitepaper figures** (document diagram). Boxes linked by hashes, the Merkle tree figure,
   section numbers. Carries provenance and the hash-chain idea. Looks like: line diagrams, plain serif
   document.
5. **RFC 8391 (XMSS / WOTS+) as a plain-text standard** (standards document). Fixed-width text, ASCII
   figures of chains and trees. Carries the post-quantum vault. Looks like: monospaced figures, page
   headers.
6. **Stamped steel seed plate** (metal object). Punched letters, 24 words, rivets. Carries self-custody.
   Looks like: brushed metal, stamped mono glyphs.
7. **Exchange stock tables / ticker tape** (finance print; adjacent to the broadsheet rut). Dense figure
   columns, symbols, up/down marks. Carries "capital markets". Looks like: newsprint columns.

The list spans five families (print, stationery, data record, document, metal). Seed plate and ticker tape
lose on product clarity (metal is a costume on a web page; ticker tape is the broadsheet default).

### Chosen world: underprint and register

Candidates 1 and 2, fed by the real records of 3, 4 and 5.

- **Underprint (Persuade's material).** Lime `#c6ff3d` is treated as underprint ink: large flat fields
  that *carry information* (the denomination ruler, the genesis header plate), always with black ink on
  top. It never glows, never fades, never outlines. This is how black and lime stay the brand while
  stopping being "neon accent on black": lime owns whole regions with content in them, or it is absent.
- **Register (Operate's discipline).** Every amount is an integer of sats set in a monospaced face,
  right-aligned on a shared digit grid, with its BTC value beneath and a provenance stub (contract, block)
  under the panel title. Rules separate rows; boxes are rare.
- **Records as pictures.** The page's images are the product's own records drawn exactly: the sat
  denomination ruler, the deployment register on a block-height axis, the 1,024-leaf key tree, the genesis
  block header with its byte widths, a double-entry T-account for trader versus pool.

Why it fits *this* content and not a neighbour's: a launchpad, a vault, a perps desk and a pool would each
get their own look anywhere else; what unifies Sablehood is the unit and the checkability, and this world
is made of exactly those two things. Remove the name and the page still says "BTC, counted in sats, here
are the records".

**Category standard ("the usual"), offered and not taken:** a Hyperliquid/GMX-style dark trading app with
neon green and candle charts. Recorded so the owner can ask for it; not recommended.

**Honest risk:** the register discipline can tip into "monospace as technical costume". The rule in §3
confines mono to figures and machine text, which this product has in abundance.

### Direction contract (impeccable new-work §5)

- **THESIS:** Sablehood's page is a denomination and a register: one unit, drawn exactly, and every figure
  traceable to a block. It refuses the neon-on-black trading dashboard and the lime poster with nothing in it.
- **OWN-WORLD:** Lime underprint fields carrying black-ink records; a green-black ground ramp derived from
  the lime hue; Libre Franklin in heavy weights for the voice; Martian Mono for every figure and hash;
  rules instead of boxes; corners nearly square.
- **STORY:** The visitor sees that everything is counted in sats (the ruler), that five products sit on one
  chain at known blocks (the register), how the vault's two signatures work (the key tree), who carries the
  trader's risk (the T-account), and where to check each claim (genesis plate, Verify tools); then launches
  a token or opens the market page.
- **FIRST VIEWPORT:** Headline in bone on black, left-aligned on the 12-column grid, columns 1 to 9,
  Libre Franklin 800 at up to 96px, two lines at 1440; lead and the two actions under it; a full-bleed lime
  band filling the lower ~40% of the screen holds the denomination ruler (1 BTC to 1 sat, nine place values)
  and the readout `100,000,000 sats`. Primary action "Launch a token" is bone-filled with black text (the
  lime is already spent on the band); "Trade BTC-USD" is a bone outline; both sit above the band, right of
  the lead.
- **FORM:** Hand-derived world (candidates 1 + 2 fused), first of seven by resonance. `seed: none (unavailable)`.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

---

## 2. Palette

Strategy: **Committed** on Persuade (lime owns ~35–45% of the hero screen and the genesis plate; absent
elsewhere), **Restrained with jobs** on Operate (lime is the one primary action per screen and the
"checked" mark; state colours carry meaning). Dark only: the owner pinned black, and the physical scene
(a desk at night beside a block explorer, a phone in hand) agrees.

The neutrals are a single green-black ramp derived from the lime hue so the ground and the ink read as one
set of inks rather than "grey UI plus neon".

| Token | Hex | Role |
|---|---|---|
| `sable` | `#0A0B08` | Ground. The sheet everything is printed on |
| `moss` | `#13160F` | Raised panels on Operate pages |
| `peat` | `#1C2016` | Fields, wells, table heads, active nav row |
| `seam` | `#2C3322` | Hairline rules between rows (decorative separator only, never a control edge) |
| `rule` | `#646E57` | Control borders, input outlines, focus-ring offset ground (≥3:1) |
| `bone` | `#ECEEE3` | Text; primary button fill |
| `lichen` | `#9CA290` | Secondary text, units, labels |
| `gild` | `#C6FF3D` | Lime underprint: hero ruler band, genesis plate, the one primary action on Operate, selection, "checked" mark |
| `ink` | `#0A0B08` | Text and figures on lime (same value as sable) |
| `bark` | `#3A4A08` | Secondary text on lime (source lines, captions on plates) |
| `rise` | `#3EE08F` | Gains, long, "agree" |
| `ember` | `#FF6A45` | Losses, short, burned keys, RPC disagreement |
| `lamp` | `#FFB547` | Countdowns (14-day exit, timelock), single-RPC state |
| `frost` | `#6EE7D8` | Verified / post-quantum marks |

Contrast (WCAG 2.x, computed; AA body 4.5, large/UI 3.0):

| Pair | Ratio | Use |
|---|---|---|
| bone on sable | 16.82 | body text |
| bone on moss | 15.58 | panel text |
| bone on peat | 14.13 | table heads, active nav |
| lichen on sable | 7.50 | secondary text |
| lichen on moss | 6.95 | panel labels |
| lichen on peat | 6.30 | head labels |
| ink on gild | 16.70 | all text on lime |
| bark on gild | 8.22 | source lines on lime |
| gild on sable | 16.70 | lime marks on ground |
| gild on moss | 15.46 | lime marks in panels |
| rule on sable | 3.67 | control borders |
| rule on moss | 3.40 | control borders in panels |
| rise on moss | 10.67 | gains |
| ember on moss | 6.44 | losses, errors |
| ember on sable | 6.95 | errors on ground |
| lamp on sable | 11.23 | countdowns |
| frost on moss | 12.25 | verified |
| ink on bone | 16.82 | primary button label |
| seam on sable | 1.51 | decorative rules only, never a control edge or information |

Rules:
- No gradients, glows, glass, blur, grain, tinted shadows or translucent overlays. Explicit colours only.
- Lime is either a field with content in it or a single small mark with a job. Never a stroke, an
  outline or a text colour for a headline word.
- One lime action per screen. On Operate the top-bar "Connect wallet" becomes a bone-outline button whenever
  the page body offers its own connect action.
- State colours always come with a word or shape (dot + label, sign, icon); never colour alone.
- `brand.ts` `theme` and `globals.css` `@theme` must be updated together; `test/misc.test.ts` already checks
  drift and AA for named pairs.

---

## 3. Typefaces

Two families, both OFL-1.1, self-hosted from npm (versions checked with `npm view` on 2026-12-16):

| Package | Version | Axes | Roles |
|---|---|---|---|
| `@fontsource-variable/libre-franklin` | 5.3.x (font v20) | wght 100–900, ital | Display, headings, body, UI, labels |
| `@fontsource-variable/martian-mono` | 5.3.1 (font v6) | wdth 75–112.5, wght 100–800 | Figures (sats, BTC, prices, blocks), addresses, hashes, the denomination readout |

Why these, for this product:
- **Libre Franklin** is the open revival of Franklin Gothic (Morris Fuller Benton, 1902), the American
  gothic of financial print: stock pages, annual reports, exchange signage. It is plain, heavy at 800–900,
  and unfashionable in exactly the way "capital markets" should be. It is not on impeccable's list of
  defaults, it is not Archivo, and it is not condensed: the v3 condensed ticker-board voice is retired.
- **Martian Mono** because sats are 8-decimal integers and must align digit for digit, and Libre Franklin
  has no tabular figures (its GSUB carries `frac`, `numr`, `dnom`, `liga` only; checked on the shipped
  woff2). Martian Mono's squarish digits read like stamped serial numbers, and its width axis lets the
  denomination readout run wide (wdth 112.5) while addresses run narrow (wdth 87.5). Mono is never used for
  labels, nav, buttons or headings: only for figures and machine text, which is what it is for.
- Geist Mono is removed (replaced by Martian Mono). Archivo is removed.

Loading: `next/font/local` with the latin `wght-normal` file of Libre Franklin and the latin `wdth-normal`
file of Martian Mono (it carries both axes), `display: swap`, metric fallbacks
(`Arial` with `size-adjust` for Franklin, `ui-monospace` for Martian), preload both. Italic file only if a
page uses it (the whitepaper quote).

Scale (desktop / mobile), 4px baseline:

| Role | Face | Size / line-height | Weight | Tracking | Where |
|---|---|---|---|---|---|
| `display-xl` | Franklin | clamp(44px, 6.4vw, 96px) / 0.98 | 800 | -0.03em | Home headline only |
| `display` | Franklin | 56 / 1.0 → 36 | 800 | -0.025em | Home section titles |
| `title` | Franklin | 40 / 1.05 → 30 | 700 | -0.02em | Operate page titles |
| `h2` | Franklin | 28 / 1.15 → 24 | 700 | -0.015em | Panel group headings |
| `h3` | Franklin | 19 / 1.25 → 18 | 600 | -0.005em | Panel titles |
| `body` | Franklin | 17 / 1.55 → 16 / 1.55 | 400 | +0.005em (light on dark) | Prose, ≤ 68ch |
| `small` | Franklin | 14 / 1.45 | 400 | 0 | Help text |
| `label` | Franklin | 13 / 1.3 | 500 | 0, sentence case | Field and table labels |
| `denom` | Martian | clamp(40px, 6.4vw, 96px) / 1.0 | 700, wdth 112.5 | -0.02em | Hero readout only |
| `figure-lg` | Martian | 32 / 1.1 → 26 | 500, wdth 100 | 0 | Headline figures in panels |
| `figure` | Martian | 15 / 1.4 | 400, wdth 100 | 0 | Table and register values |
| `machine` | Martian | 13 / 1.4 | 400, wdth 87.5 | 0 | Addresses, hashes, tx ids, provenance stubs |

Rules (from craft-floor and frontend-design): no ALL-CAPS labels, no eyebrow/kicker above a heading, no
single accented word in a headline, no `A · B · C` meta strings, no `→` appended to buttons, headings
`text-wrap: balance`, body `text-wrap: pretty`, display max 96px, tracking floor -0.04em. Numbers: sats
with thin grouping (`100,000,000`), BTC with eight decimals only where precision matters.

---

## 4. Shape, rules and depth

- Radius by hierarchy, near-square (taste skill: sharp for fintech): plates and full-bleed bands 0;
  panels 4px; buttons, inputs, selects 2px; status dots and the toggle thumb fully round. Nothing else.
- Structure is drawn with rules (1px `seam` between rows, 1px `rule` around controls), not with nested
  boxes. Two boxes deep at most; a panel never contains a panel.
- Depth: none on panels. One elevation for sheets/modals: `0 16px 40px #000` with a 1px `rule` edge.
- Icons: keep the project's own hand-drawn set in `components/icons`, one stroke (1.5px at 20px), no
  unicode glyphs or emoji standing in.
- Focus: 2px `gild` ring with 2px `sable` offset on dark; 2px `ink` ring on lime fields.
- Selection: `gild` background, `ink` text. Caret: `gild`. Scrollbar: `rule` thumb on transparent.

---

## 5. Layout system

- 12-column grid, max content width 1280px, gutters 24px desktop / 48px tablet edge / 20px phone. Equal
  left and right content edges everywhere (taste house rule 4).
- Spacing scale on a 4px base: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. More space above a heading than
  below it.
- Home (Persuade): one section per screen at 1440×900 (each section 1 or 2 screens tall, hero alone on the
  first), sections top-aligned, no neighbour peeking (taste layout-v4). Left-aligned throughout; nothing is
  centred.
- Operate: predictable, dense, stable. Page header is short so work starts above the fold.

### Home composition (Persuade)

Order follows the visitor's argument, not a feature list: unit → products on chain → how the vault holds →
who carries trading risk → how to check → who can take your money → act.

```
DESKTOP 1440 × 900, screen by screen

S1  HERO (1 screen) ───────────────────────────────────────────────────────────────
┌───────────────────────────────────────────────────────────────────────────────┐
│ [door] Sablehood    Launch  Trade  Provide  Vault  Verify  Docs   [Launch a token]│ nav, sable
│                                                                               │
│ Building BTC-denominated capital                                              │ display-xl, bone,
│ markets on Robinhood Chain.                                                   │ cols 1–9
│                                                                               │
│ Post-quantum vaults, BTC-paired liquidity      [Launch a token] (Trade BTC-USD)│ body 19 lichen;
│ and sats-margined derivatives.                                                │ bone fill / outline
│███████████████████████████████████████████████████████████████████████████████│ lime band, full bleed,
│█ 1.00000000 BTC  ──▶  100,000,000 sats                                       █│ ~40% of the screen;
│█ |          |          |         |        |       |      |     |     |       █│ denom readout in ink
│█ 1 BTC     0.1        0.01      0.001   0.0001  0.00001 ...           1 sat  █│ ruler: 9 place values,
│█ 100,000,000 10,000,000 1,000,000 100,000 10,000 1,000  100   10     1      █│ BTC above, sats below
│█ Source: 1 BTC = 10^8 sats, Bitcoin Core COIN constant                       █│ bark source line
│███████████████████████████████████████████████████████████████████████████████│
└───────────────────────────────────────────────────────────────────────────────┘

S2  DEPLOYMENT REGISTER (1 screen) "Five markets, one unit." ────────────────────────
│ display title, cols 1–7; one plain line from suiteBody, cols 1–6               │
│                                                                               │
│ block 138,504,324 ──────────────── 138,547,079 ───────────── 138,614,257/318 ── ┄┄┄ not deployed
│   ●                                   ●                             ● ●         ○
│   Launch                              Hold                    Provide  Trade     Bridge
│   LaunchRegistry 0xADF1…f436          SableVault 0xD4f9…7745   (two lanes:      Coming soon,
│   One line from suite[].line          One line                  61 blocks apart) custodial
│   Live  Open                          Live  Open               Live Open        Read how it works
│ (axis = linear block height; labels in two lanes where blocks crowd; each entry links to its page;  │
│  each address links to robinhoodchain.blockscout.com)                         │

S3  HOLD (1 screen) "A wallet key alone gets one slow, visible move." ────────────────
│ title + two short paragraphs, cols 1–6                                        │
│ ┌ key tree, full width: 10 levels, 1,024 leaves as 1px ticks ────────────────┐ │
│ │            root ── registered once to your wallet                          │ │
│ │          /      \                                                          │ │
│ │  ...1,024 one-time keys...  leaf 37 ember: "signed once, burned"           │ │
│ │  annotation: "2 signatures on every withdrawal: wallet and hash key"       │ │
│ │  annotation: "14 days of public waiting on a wallet-only exit"             │ │
│ └ one WOTS+ chain drawn beside the burned leaf: 15 hash steps (W = 16) ──────┘ │
│ Source: WOTS+ per RFC 8391; parameters packages/wots/src/constants.ts          │

S4  TRADE AND PROVIDE (1 screen) "Margined in sats, with an open pool on the other side." ─
│ title cols 1–7                                                                │
│  Trader                         │  Pool                                       │ a T-account: two
│  margin in, sats    + ...       │  reserved at open     ...                   │ ruled columns,
│  PnL, sats          + ...       │  PnL, sats            − ...                 │ mirrored entries,
│  (Example, computed with packages/perps-math, labelled "Example")             │ Martian figures
│  BTC-USD, inverse, size in USD, margin cbBTC. Status: opens once governance   │
│  lists it.  (Go to Provide)  (Read the perps maths)                           │

S5  VERIFY (1 screen) "Start with what you can check." ───────────────────────────────
│ whitepaper line, Franklin italic 28, cols 1–8:                                │
│ "What is needed is an electronic payment system based on cryptographic proof  │
│  instead of trust…"  Satoshi Nakamoto, Bitcoin whitepaper (2008), section 1   │
│███ genesis header plate (lime, full bleed) ███████████████████████████████████│
│█ 01000000 | 0000…0000 | 3ba3edfd…4a5e1e4a | 29ab5f49 | ffff001d | 1dac2b7c   █│ 80 bytes, field
│█  version4   prev 32      merkle root 32      time 4     bits 4     nonce 4   █│ widths ∝ bytes
│█ hash 000000000019d6689c08…e26f   block 0, 2009-01-03 18:15:05 UTC           █│
│███████████████████████████████████████████████████████████████████████████████│
│ Scan an address   Run the proof   Contracts   Status    (text list, one lead each)│

S6  TRUST (1–2 screens) "Who can take your money, and what limits them." ─────────────
│ the trust table as a register: Part | Who | How it is limited, rules only      │

S7  CLOSE + FOOTER ─────────────────────────────────────────────────────────────────
│ "Launch, hold and trade, all in BTC."  (Launch a token) (Read the docs)        │
│ footer: nav groups, "Nothing here is investment advice.", sources line         │
```

```
MOBILE 390 × 844

S1  [door] Sablehood          [≡]
    Building BTC-
    denominated capital
    markets on Robinhood
    Chain.                       (44px, 5 lines max)
    Post-quantum vaults, …
    [Launch a token      ]       full-width bone
    [Trade BTC-USD       ]       full-width outline
    ███ lime band ███████████    starts at ~62% of the screen, runs into S1's lower edge
    █ 100,000,000 sats      █    readout 40px
    █ 1 BTC ─ 100,000,000   █    ruler becomes a vertical ladder: 9 rows,
    █ 0.1   ─  10,000,000   █    BTC left, sats right-aligned (Martian)
    █ …     ─ …             █    first 3 rows in the fold, the rest scrolls
    █ 1 sat ─ 1             █

S2  Register as a vertical axis on the left edge: block numbers down the rule, products as entries
    to its right; Bridge last, dashed.
S3  Key tree turned 90°: root at top, a 1,024-tick fringe; annotations stack below.
S4  T-account stacks: Trader block, then Pool block, each ruled.
S5  Quote, then genesis plate as six stacked field rows (label, bytes, value).
S6  Trust register as stacked rows: Part as heading, Who and Limit as two paragraphs.
```

What this refuses: a centred headline, a split hero with a product picture on one side, a row of three
equal cards, a stat strip, alternating zig-zag sections.

### Operate pages (Launch, Vault, Trade, Provide, Bridge, Portfolio, Verify tools)

The world lends type, palette, density and one signature move; layout, navigation and controls are the
standard ones (impeccable mode-operate).

```
DESKTOP 1440
┌──────────┬─────────────────────────────────────────────────────────────────────┐
│ [door]   │ Robinhood Chain, 2 RPCs agree at block 139,627,424      (Connect wallet)│ top bar 56px;
│ Sablehood│─────────────────────────────────────────────────────────────────────│ read state as text
│          │ Provide                                                             │ title 40
│ Launch   │ Fund the counterparty pool with cbBTC, counted in sats.              │ lead ≤ 60ch, lichen
│ Markets  │ SablePool 0x813B…D433, deployed at block 138,614,257                 │ provenance stub, machine
│ ▪ Trade  │                                                                     │
│   Provide│ ┌ Pool ─────────────────────────────────┐ ┌ Your sLP ───────────────┐ │
│   Spot   │ │ NAV                    12,345,678 sats│ │ [Deposit] [Withdraw]     │ │ register rows:
│   Bridge │ │                        0.12345678 BTC │ │ amount        sats input │ │ label left (Franklin),
│ Hold     │ │ Reserved for open pos.  1,000,000 sats│ │ (Deposit cbBTC)  ← lime  │ │ value right (Martian),
│   Vault  │ │ Free assets            11,345,678 sats│ │                          │ │ BTC beneath in lichen
│   …      │ │ Utilisation                 8.10 %    │ └──────────────────────────┘ │
│ Verify   │ │ cap 80.00 %                           │                            │
│   Scan … │ └───────────────────────────────────────┘                            │
│          │ Realised history   from block 138,614,218 to 139,627,424  [period ▾] │ table, sortable heads
└──────────┴─────────────────────────────────────────────────────────────────────┘
(figures above are layout placeholders for this wireframe only, not data; the build shows chain reads)
```

- **Shell:** left rail 232px ≥1024px (collapsible to 64px), top bar, bottom tab bar on phones (existing
  `MobileTabBar`). Rail groups in sentence case; active item = `peat` fill, bone text, a 6px lime square
  before the label (a leading mark, not a side bar). The lime fill is reserved for the page's primary action.
- **Read state strip, not callouts:** the two-RPC state is one line of text in the top bar (or a 32px strip
  under it on phones): dot + words. `rise` dot "2 RPCs agree at block N"; `lamp` dot "Only one RPC answered.
  Signing is off until a second agrees."; `ember` dot "RPCs disagree. Signing is off." Copy from
  `perpsCopy.reads`. No bordered alert boxes, no warning triangles in the page body. Form-level errors stay
  inline under their field.
- **Signature move: the register figure.** Every amount: integer sats in Martian Mono, right-aligned on one
  digit grid per panel, unit "sats" in lichen after it, BTC (8 dp) beneath in 12px lichen. Every panel title
  carries a provenance stub (contract name + short address linking to the explorer, or "from block A to
  block B"). A value that changes since the last read gets its changed digits marked (see motion).
- **Panels:** `moss`, 1px `seam` border, 4px radius, 24px padding, title `h3`, rows 40px with `seam` rules.
  Panels vary in width by content (8/4, 7/5, full), never three equal across.
- **Page header:** title (40px), lead, provenance stub. No eyebrow, no display-size 80px titles.
- **Empty and not-yet states are composed, not blank:**
  - `/trade` before listing: the market's spec sheet as a register (market BTC-USD; kind inverse, size in USD;
    margin cbBTC, counted in sats; orders two-step against oracle rounds; status "Opens once governance lists
    it") plus the listing path as a real three-step sequence (proposal, timelock, listed) with the current
    step marked, and "Go to Provide". No invented dates or feed addresses.
  - `/vault` without a wallet: the two-signature explanation with the small key-tree glyph (wallet + one
    hash key; 1,024 keys; 14-day public exit) and one lime "Connect wallet".
  - `/launch`: "Your token" form first and full-width on phones; Pons terms as a register with a labelled
    loading state ("Reading Pons' launch factory"), not a grey block; "How a launch works here" as a
    numbered list (it is a sequence) in a single column beside or under the form, not three equal columns.
- Docs (Read): 68ch measure, Franklin body 17/1.6, h2 28, code and addresses in Martian Mono, tables as
  registers, a left contents rail on desktop.

---

## 6. Authentic assets (all offline, all with a source line)

The owner asked for authentic assets with identifiable sources; that brief wins over the taste kit's "no
caption under images" rule. Each asset carries one short source line in `bark` (on lime) or `lichen` (on
dark), set in `small`, linked where a public URL exists. The footer repeats the list.

| Asset | Exact content | Source line | Where |
|---|---|---|---|
| Sat denomination ruler | 1 BTC = 100,000,000 sats; nine place values 10^0…10^-8 BTC with sat equivalents | "1 BTC = 10^8 sats (Bitcoin Core, `COIN` in `src/consensus/amount.h`)" | Home S1 |
| Deployment register | LaunchRegistry, SableVault, SablePool, SablePerps addresses and deploy blocks; SableBridge predicted address marked not deployed | "Deployment record `deployments/4663.json`, commit 5a8aac9; check on robinhoodchain.blockscout.com" | Home S2; provenance stubs on every Operate page; `/contracts` |
| Key tree | 1,024 leaves, height 10, 2,047 nodes; WOTS+ W = 16, 67 chains, 15 steps | "WOTS+ as specified in RFC 8391 (XMSS); parameters `packages/wots/src/constants.ts`" | Home S3; `/vault` empty state (glyph); docs |
| T-account | Trader and pool entries computed with `@sablehood/perps-math` from stated example inputs | "Example. Computed with the contract maths in `packages/perps-math`" plus the `Example` badge | Home S4; `/docs` perps page |
| Genesis block header | 80-byte header hex, parsed fields, hash `000000000019d6…e26f`, 2009-01-03 18:15:05 UTC | "Bitcoin block 0 header, public chain data; parsed by `apps/web/src/lib/btcHeader.ts`" | Home S5; `/bridge` (header relay explainer) |
| Whitepaper line | "What is needed is an electronic payment system based on cryptographic proof instead of trust, allowing any two willing parties to transact directly with each other without the need for a trusted third party." | "Satoshi Nakamoto, Bitcoin: A Peer-to-Peer Electronic Cash System (2008), section 1. MIT licence." | Home S5 (Verify section only; never next to the custodial bridge) |
| Door mark | `public/brand/sablehood-mark.svg` | brand asset | Nav, favicon, OG |

Not used, on purpose: stock photos (none available, none wanted), Chainlink feed addresses (not verified in
this build), price charts or volumes (no data to show), partner logos, generated illustrations. All diagrams
are SVG generated from the constants at build time, so they cannot drift from the code.

---

## 7. Motion

Library: **GSAP 3.15.1** with **@gsap/react 2.1.2** (`npm view` checked; all plugins ship free in `gsap`).
Plugins: `ScrollTrigger`, `DrawSVGPlugin`. Not used: SplitText, ScrollSmoother, Observer, Lenis, any
smooth-scroll. All GSAP code in `useGSAP` with a `scope` ref, client-only, wrapped in `gsap.matchMedia()`
with `reduceMotion: "(prefers-reduced-motion: reduce)"`. Content is server-rendered in its final state;
every tween is a `from` that only runs on the client, so no-JS and failed-JS pages are whole.
`motion/react` stays only where it already drives the shell (sheet, toasts); one library per element.

### Authored moments (two, on the home page only)

**M1, hero: the decimal shift (on load, once per session).** Purpose: show the unit before anything else.
- 0.00–0.45s: the ruler's baseline draws left to right (`DrawSVG` 0→100%, `power2.inOut`); the nine ticks
  stamp in as a list (`scaleY` 0→1 from the baseline, stagger 0.035s, `expo.out`, total ≤ 0.35s).
- 0.30–1.10s: the readout starts as `1.00000000 BTC`; the decimal separator steps right one place at a time
  (`x` by one digit cell, `ease: "steps(8)"`, 0.8s) while leading zeros drop out of the digit columns,
  ending on `100,000,000 sats`. Digit cells use a rolling-column technique (adapted from React Bits
  `Counter`, rewritten in GSAP, no dependency).
- 1.10–1.40s: the `1 sat` tick at the far end inverts (ink cell on lime) with a 1.06→1 `scale`, `expo.out`.
- Headline, lead and buttons do not animate. Total 1.4s. `sessionStorage` key skips it on return visits.
- Mobile: same timeline on the vertical ladder; ticks stagger down instead of across.
- Reduced motion: no drawing or stepping; the readout cross-fades from `1 BTC` to `100,000,000 sats`
  over 200ms (opacity only).

**M2, deployment register (scroll-triggered, once).** Purpose: the products appear in the order the chain
deployed them.
- `ScrollTrigger` on S2, `start: "top 65%"`, `once: true`, no scrub, no pin.
- The block axis draws (`DrawSVG`, 0.9s, `power2.inOut`); each product marker stamps in at the timeline
  position where the line reaches its block (`position = 0.9 × (block − first) / (last − first)`), so timing
  is the data. Marker: `scale` 0→1, 0.25s, `back.out(1.4)` is not used; `expo.out` only.
- Text labels, sentences and links are visible from the start; only the axis and markers move.
- Reduced motion: static, drawn state.

### Interaction motion (answers a person)

- **Genesis plate fields:** each field is a `<button>` in a list. Hover or focus highlights that field's
  bytes in the hex: an ink block wipes in behind them (`clip-path: inset(0 100% 0 0)` → `inset(0)`, 180ms,
  `power2.out`; out 120ms) and the bytes turn lime. Tap toggles on touch. Reduced motion: instant swap.
- **Register figure change (Operate):** when a chain read changes a value, only the digits that changed get a
  `peat` background for 400ms then fade (CSS transition). Shows what moved without a ticker effect.
- **Buttons:** colour swap 150ms in / 120ms out; press `translateY(1px)` 90ms. No lift, no scale on hover.
- **Product entries and nav rows:** underline draws on the name (`background-size` 0→100%, 180ms). No
  card lift, no row fill.
- **Steppers (two-step orders, launch steps, vault rotation):** the active step's rule fills `scaleX` 0→1,
  240ms, `power2.out`.
- **Sheets and menus:** existing `motion/react` 200ms open / 120ms close.

Timings follow impeccable: feedback 100–150ms, state 150–300ms, focal entrance ≤ 1.4s; exits faster than
entrances; no bounce or elastic.

### What stays static

Headlines, section titles, paragraphs, tables, panels, product entries, the trust register, the T-account,
the key tree (drawn, not animated), the footer, every Operate page on load. No scroll reveals, no
fade-up-on-enter, no parallax, no marquee, no cursor effects, no intro splash, no autoplay sound (the
`SoundProvider` stays off by default).

### Component sources considered

- **React Bits** (licence: MIT + Commons Clause; copy patterns, don't resell): adapt only the rolling digit
  column idea of `Counter` for M1, re-implemented with GSAP and project tokens. Rejected: `DecryptedText`,
  `ScrambledText`, `GlitchText` (hacker costume), `SplitText`/`BlurText` (uniform fade-up), `Aurora`, `Silk`,
  `Threads` (gradient/glow grounds), `SpotlightCard`, `GlareHover` (glass and spotlight), `Magnet`,
  `ClickSpark`, `Dock`.
- **Uiverse** (MIT): nothing on Persuade. On Operate, if a sats/BTC display toggle is added, build it as a
  native segmented `<button aria-pressed>` pair; use a Uiverse switch only as visual reference, re-tokenised,
  with focus and labels fixed. No Uiverse loaders: loading states are labelled text plus a register-shaped
  skeleton.

---

## 8. Tells we refuse

- Purple, violet or blue gradients; any gradient; gradient text.
- Glassmorphism, backdrop blur, glows, neon halos, grain, noise, measuring-grid backdrops.
- Rounded "SaaS cards" with soft grey shadows; radii above 4px on anything but dots.
- Centred headline over three equal cards; split hero (copy left, product right); stat strip of big
  number + small label; bento grids; zig-zag alternating sections.
- Eyebrow/kicker labels above headings; ALL-CAPS tracked labels; `A · B · C` meta strings; `→` appended to
  links; one highlighted word in a headline; 01/02/03 numbering on things that are not sequences.
- Mono as costume (labels, nav, buttons in mono).
- Lime as outline, stroke, glow or text colour of a headline word; lime on every active state.
- Warning boxes with triangles for read state; "Unaudited"; the banned words in PRODUCT.md.
- Fade-and-slide-up on sections; staggered card reveals on scroll; hover lifts; parallax; scroll-jacking;
  splash intros; per-letter headline tricks.
- Default AI faces (Inter-as-display, Space Grotesk, IBM Plex, DM Sans, Outfit, Instrument Sans/Serif,
  Fraunces…) and the v3 condensed Archivo.
- Stock photos, invented figures, invented feed addresses, fake testimonials or partner logos.

---

## 9. Review against the skills' anti-pattern lists, and what was revised

The first plan was checked against impeccable's calibration list and craft-floor "Refuse" list,
frontend-design's five convergence traits, the taste skill's Never list and the redesign audit list. Changes
made before finalising:

1. **Hero composition.** First draft put the lime field as the right half of the hero with the ruler inside
   and copy on the left: that is the split-hero template (mode-persuade). Revised to a full-bleed band under
   a left-aligned headline, so the unit reads as the ground of the page.
2. **Highlighting.** First draft marked "BTC-denominated" in the headline with a lime highlight: the single
   accented word tell. Revised: lime marks data (fields, the readout, the checked state), never words.
3. **Vault facts.** First draft set 1,024 / 2 / 14 days as a stat row: the hero-metric template. Revised to
   annotations on the key-tree diagram, where each number points at the part of the structure it describes.
4. **Typeface.** First shortlist included Space Grotesk and IBM Plex for a "technical" voice: both on
   impeccable's defaults list, and the "tech wants mono/grotesk" association it exists to break. Revised to
   Libre Franklin, chosen from the financial-print tradition, with Martian Mono confined to figures.
5. **Mono for labels.** Dropped: costume. Mono only for figures and machine text.
6. **Product order.** First draft numbered products 01–05: not a sequence. Revised to deploy-block order on
   a real axis, which is a sequence and is data.
7. **Ground colour.** Pure `#000` (v3) and generic tinted near-black `#0B0B0B` are both flagged tells.
   Revised to a ramp tinted from the lime hue so ground, panels and ink read as one ink set, with a stated
   reason.
8. **Light plate.** First draft set the whitepaper and genesis header on an off-white paper plate: a
   "random light section" and a step toward the cream-paper default. Revised: the genesis plate is lime
   (brand ink), the quote stays on the black ground.
9. **Oracle feeds.** First draft showed Chainlink feed addresses on the Trade section. `markets.ts` has
   `primaryFeed: null` (not verified), so they are removed; the section shows market status from copy instead.
10. **Motion.** First draft had the headline enter line by line (the taste kit's default hero entrance).
    Revised: the headline is static; the entrance belongs to the unit (M1), which only this product has.
11. **Callouts.** First draft kept amber alert boxes on Operate pages; project rules ban warning-style
    callouts. Revised to a one-line read-state strip.

## 10. Verification required before calling the build done

- Playwright captures of `/`, `/launch`, `/trade`, `/vault`, `/pool`, `/contracts`, `/docs` at 1440×900,
  1024×768, 768×1024 and 390×844 (plus 320 for overflow), full page and fold, opened and read.
- M1 and M2 captured mid-animation and settled, once normally and once with `reducedMotion: "reduce"`.
- Contrast of every token pair in §2 by test; axe suite green; keyboard path through the genesis plate
  fields; focus ring visible on lime and dark.
- Home: each section one or two screens at 1440×900, no neighbour heading in a tile; equal edges.
- No console errors; GSAP contexts reverted on route change (navigate home → trade → home twice).
- Fonts: only the two families load; no CDN requests.

## 11. v4.1 addendum: app-first home (reference study: uniference.app)

The owner pointed at uniference.app as a UX reference: borrow lightly, optimise, do not copy. What we take,
and how it changes for Sablehood (our palette, type, shapes and assets stay as specified above):

| Their pattern | Why it works | Our version |
|---|---|---|
| The working tool is the hero, directly under a one-line headline | Visitors act in the first screen; no marketing scroll before the product | Home first screen = headline (left-aligned, not centred, not thin) + the **Launch** widget, live, on the right. The sats ruler band moves to sit directly under this first screen as the hinge into the explanatory sections |
| Token fact sheet: Contract, Network, Pool, Tax, Owner/admin, Mint, Liquidity, each value linked on-chain | Trust is shown as checkable facts, not claims | **Fact sheet** register beside the widget: Network (Robinhood Chain, 4663), Launches via (Pons), Pair asset (cbBTC, read on chain), Governance (2-of-2 multisig + guardian WOTS+ key), Timelock (48 h, from the governor), Fee recipient (company address, holds no role), Contracts (count deployed, link to /contracts). Every value comes from config or deployments/4663.json, mono addresses link to robinhoodchain.blockscout.com. No value invented |
| "How to use it, Step 1 of 5" card with Hide | Teaches the flow in place, dismissible, remembers state | **Guide** card above the widget: 3 steps for launching (connect, name + ticker, sign once), step count in Martian figures, "Hide" stored in localStorage; reopens from a small "How it works" link |
| "What is visible" ledger under the action (Payer wallet: visible, Receiving address: fresh) | Tells the user exactly what the action exposes | **What happens on chain** ledger under the Launch button: Your wallet (recorded as creator), Pair (BTC via cbBTC), Pool after graduation (locked BTC pool), Fees (where they go). Status dots use rise/lamp meaning colours, labels in sentence case |
| Search in the top bar, "/" to focus | Power users jump straight to a token | **Paste a token or address** field in the site header (and app top bar on wide screens), "/" focuses it; a launched token address opens its token page, any other address opens /scan with it prefilled; invalid input shows an inline message |
| Product / Token toggle | Two audiences, one page | Not taken: we have one product line |
| Large decorative render behind the hero | Atmosphere | Not taken: our imagery stays the product's own records (DESIGN.md §6) |
| Centred, thin, wide headline | Their brand | Not taken: ours stays left-aligned Franklin |
| Footer trust line (No cookies, No analytics, Keys stay in browser) | Quiet reassurance | One footer line with only true statements about this site (check the code before writing each claim) |

Home order becomes: S1 app-first screen (headline, guide, Launch widget, fact sheet, on-chain ledger) → sats ruler
band → S2 deployment register → S3 Hold → S4 Trade/Provide → S5 Verify → S6 trust table + closing. M1 moves to the
ruler band (plays once when it enters view); M2 unchanged.
