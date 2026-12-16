# Sablehood design direction (v3)

Brief: the owner picked black and lime, then judged the result "clearly AI-generated" (fonts, UI, motion).
This direction keeps black and lime but changes how they are used, and removes the template tells.
Written with Anthropic's `frontend-design` skill.

Subject: BTC-denominated capital markets (launch, vault, trade, provide). Audience: people who hold BTC
and count in sats. Primary job: make it obvious what each product does and let people use it with confidence.
Vernacular we draw from: share certificates, ticker boards, ledger columns, sats as the unit of account.

## Colour (flat ink, no light effects)
| token | hex | role |
|---|---|---|
| sable | #000000 | ground. True black, not a tinted near-black |
| pelt | #121212 | raised panels |
| stone | #1c1c1c | fields, wells, table heads |
| bone | #ecece4 | text |
| ash | #8f8f87 | secondary text (AA on all three grounds) |
| gild | #c6ff3d | lime, used as a FLAT SLAB: the hero field, primary buttons, the active nav row, selection. Black text on it. Never a glow, never a gradient, never thin lime strokes as decoration |
rise / ember / lamp / frost stay for their data meanings only (gains, losses, countdowns, verified).

Removed: radial lime glows, the measuring-grid backdrop, film grain, `shadow-glow`, gradient fills,
tinted pastel grounds used as decoration.

## Type
- One family: **Archivo** (variable, `wdth` 62–125, `wght` 100–900), self-hosted from `@fontsource-variable/archivo`.
  - Display: `wdth` 62, `wght` 800, leading 0.86, tracking -0.01em. Big, condensed, ticker-board. Sentence case.
  - Headings: `wdth` 75, `wght` 700.
  - Body / UI: `wdth` 100, `wght` 400/500, 16px base, leading 1.5, line length ≤ 72ch.
  - Labels: `wdth` 87, `wght` 600, 13px, sentence case, no letter-spacing.
- Mono (Geist Mono) only where the content is machine text: addresses, hashes, tx ids, raw integers in inputs.
  Never for labels, pills, nav group titles or eyebrows.
- Geist Pixel: removed.

Rules: no ALL-CAPS labels; no eyebrow above every heading; no single accented word in a headline;
no `A · B · C` meta strings (use commas or separate lines); no `→` appended to button or link text;
numbering (01/02) only for real sequences (launch steps, governance steps).

## Shape
- Radius by hierarchy: panels 10px, fields and buttons 6px, pills fully round only for status dots/tags.
- Borders 1px `#ffffff1f`; no shadows on panels. One elevation level: a modal/sheet gets `0 24px 64px #000`.

## Layout
- Home hero: a full-bleed lime slab. Headline in black Archivo display, left-aligned, ~10vw, wrapping on
  two or three lines: "Building BTC-denominated capital markets on Robinhood Chain." Under it, one plain line
  (post-quantum vaults, BTC-paired liquidity and sats-margined derivatives) and two buttons: solid black
  "Launch a token", outlined black "Trade BTC-USD".
- Products: an index of full-width rows, not a bento of cards. Each row: condensed product name (display,
  ~64px) on the left, one plain sentence in the middle, live state + "Open" on the right; rows separated by
  1px rules; hovering a row turns it into a lime slab (user-triggered motion only).
- App pages: left-aligned page title in display type, then the working panels. Panels are plain pelt boxes.
- Sidebar: group titles in sentence case label style; active item is a lime slab with black text.

## Motion
- One orchestrated moment: on first load, the hero headline's `wdth` animates 125 → 62 over 700ms
  (the type compresses into place). Nothing else moves on its own.
- The old intro splash (terminal readout, sound, skip button) is removed.
- No fade-and-slide-up on sections, no hover lifts on cards. Motion that answers an action (press, open,
  confirm) is fine. `prefers-reduced-motion` turns the headline animation off.
