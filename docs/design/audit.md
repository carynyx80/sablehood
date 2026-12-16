# Design audit: why the current site reads as AI-generated

Process: `redesign-existing-projects` (scan, diagnose, then fix), with impeccable's rule that a redesign
treats the old look as evidence and anti-reference. Captured 2026-12-16 from the running dev server
(`localhost:3100`, chain 4663, stage 1) with Playwright at 1440×900 and 390×844: `/`, `/launch`, `/trade`,
`/vault`, `/pool`. The build is the v3 pass (`eb20123`, `docs/design/direction.md`). Another agent was
editing feature pages during capture, so page heights moved between runs; the findings below are about the
system, not one frame.

Scan: Next.js 15 App Router, Tailwind v4 tokens in `apps/web/src/app/globals.css`, one family
(Archivo variable, condensed for display) plus Geist Mono, `motion/react` for shell motion, hand-drawn
icon set in `components/icons`, no GSAP. Copy lives in `packages/config`.

## What the whole site does that a generator would do

1. **It is one of the four looks generated interfaces converge on.** Near-black ground, one acid-green
   accent, heavy condensed display type in flat black boxes. Impeccable lists both "near-black with one neon
   accent" and "flat saturated ink with black boxes and heavy condensed display type" as calibration
   defaults; Anthropic's frontend-design names "near-black with a single bright acid-green accent". Black
   and lime are the owner's choice and stay. What makes it read as generated is that nothing else on the
   page comes from the product: the lime and the condensed face could front any token launchpad.
2. **One typeface doing every job.** Archivo condensed 800 for display and Archivo 400 for 14px body, with
   no change of voice between "Building BTC-denominated capital markets" and a table cell. Figures (sats,
   block numbers) are set in a proportional face with no tabular figures, so columns of sats don't line
   up. That is the opposite of a product whose unit is an 8-decimal integer.
3. **No artifact, no evidence on the page.** The site has real, checkable material (the 80-byte genesis
   header parser, 15 contract addresses with deploy blocks, the WOTS+ parameters `W=16`, `LEN=67`,
   `1,024` leaves, the sat identity) and shows none of it on the home page. A generator ships slabs of colour
   and type because it has no subject matter. This product has plenty.
4. **The same panel everywhere.** `#121212` box, 1px white-12% border, 10px radius, title top-left. On the
   home page, launch, pool and trade it is the only container. The home page's middle ("Launches on the list",
   "How a launch works here") is the /launch page pasted in, panels and empty states included.
5. **Callouts as the main content.** On /trade, /launch and /pool the first thing under the title is an
   amber-bordered box with a warning triangle ("Only one RPC answered…"), and /launch stacks a red one too.
   Project rules ban warning-style callouts; it also tells visitors the product is broken before it says
   what it does. Read state is status, not an alert.
6. **Motion has no subject.** The single authored moment (headline `wdth` 125→62) is a type trick that would
   work on any headline. Everything else is `motion/react` defaults on the shell.

## Home `/` (Persuade)

- Desktop first viewport: lime slab, black condensed headline across ~70% width, subline bottom-left, two
  buttons bottom-right, nav on black above. It reads as a poster with no product in it: no unit, no
  mechanism, no proof, nothing only Sablehood could show. Lime is used as paint, not as information.
- The CTA pair (solid black + outlined black) is the stock "filled + ghost" pair.
- Product index rows (Launch / Hold / Bridge / Trade / Provide) are the strongest part: real content,
  real status. But the order is arbitrary, the row is name + sentence + dot + "Open", and the status pill
  "Live" sits on a lime dot. Nothing ties a product to the contract that makes it real.
- Below the rows the page becomes the /launch app (empty panels, an RPC warning, "No launches listed yet").
  A visitor deciding whether to trust the product sees an empty state and an error before the argument.
- "Why BTC" and "More from Sablehood" are two text-only sections with no picture or structure: the
  "empty flat sections" tell.
- Trust table is good content in a generic table chrome; it is the best evidence on the page and sits
  near the bottom.
- Mobile (390): headline wraps to five lines and fills the fold; the subline and buttons work. The floating
  Next.js dev badge overlaps content (dev only). The product rows collapse acceptably.

## `/launch` (Operate)

- Page title in 80px condensed display, then a 3-line lead, then a "Paired with BTC on Pons" eyebrow
  under the lead (a kicker in the wrong place).
- Two side-by-side panels of different heights ("Your token", "Current Pons terms"); the terms panel is a
  grey skeleton block with no label for what is loading.
- "How a launch works here": numbered 1/2/3 columns. The numbering is justified (it is a sequence), but it
  is the three-equal-columns layout the owner asked to avoid, inside a panel, at the bottom of a working page.
- Mobile: panels stack; two alert boxes take most of the first screen.

## `/trade` (Operate)

- Desktop: title, lead, amber alert, then one panel "BTC-USD opens once governance lists it." and a ghost
  button. Two thirds of the screen is black. The honest state (deployed, awaiting listing) is right; the page
  gives no picture of what the market is (inverse BTC-USD, margined in cbBTC, counted in sats, two-step
  orders on oracle rounds), so it reads as unfinished.
- Mobile: same, plus the bottom tab bar with a lime-filled active tab.

## `/vault` (Operate)

- One row "Connect a wallet to open or manage a vault on this network" with a lime button, on an empty
  screen. The vault is the product's most distinctive mechanism (wallet + one-time hash key, 14-day public
  exit, 1,024 keys) and the empty state says nothing about it.

## `/pool` (Operate)

- Info callout, amber alert, a 3×3 grid of label/value pairs ("NAV 0 sats", "Sats per sLP –"…) in a
  panel, a "Your sLP" panel, a "Realised history" panel. Values are proportional figures, left-aligned,
  so 0 sats and a future 12,345,678 sats would not align. Labels are 13px grey Archivo; values 16px bone:
  hierarchy by size alone. Provenance ("From block 138,614,218 to block 139,627,424") exists but is buried
  in a sub-caption.

## Shell

- Left sidebar with grouped nav (Markets, Hold, Verify, Learn), hand-drawn stroke icons, active row as a
  lime pill. Familiar and fine for Operate; the lime-filled active row competes with the page's primary
  button for the same colour.
- Top bar: "Robinhood Chain" status chip with an amber dot and a lime "Connect wallet" button, duplicated by
  a second lime "Connect wallet" in the page body on /vault, /launch and /pool. Two identical primary
  actions on one screen.

## What survives into the redesign

- Black ground and lime `#c6ff3d` as the brand signal (owner commitment).
- The door mark (`public/brand/sablehood-mark.svg`).
- Copy, product names, status logic, the trust table's content, the two-RPC read model.
- The product index as content (rows are right for five unequal products); its form changes.
- No glows, no gradients, no grain, no glass (carried forward as rules).

## What does not survive

- Archivo condensed as the display voice, and single-family typography.
- The lime slab hero with nothing in it, and lime as the colour of every active state.
- The generic `#121212` / 10px-radius panel as the only container.
- Amber/red alert boxes for read state.
- The /launch app embedded in the home page.
- The `wdth` headline animation.
