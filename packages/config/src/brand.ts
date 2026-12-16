// Every user-visible string, colour, logo path, domain, link, ticker and the sats-token name.
// Crypto domain tags (sablehood/v1/...) are frozen constants and deliberately NOT here.
export const brand = {
  name: "Sablehood",
  ticker: "$SABLE",
  tagline: "Launch, hold and trade, all in BTC.",
  domain: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  links: { x: "https://x.com/sablehoodx", github: "https://github.com/carynyx80/sablehood", docs: "/docs" },
  logo: { mark: "/brand/sablehood-mark.svg", og: "/brand/og.png" },
  satsToken: { name: "Sable Sats", symbol: "sbSATS", decimals: 0 },
  // Collateral of Trade and Provide on Robinhood Chain: SablePerps.sats() and SablePool.asset() are this token.
  // 8 decimals, so one base unit is one satoshi and every amount is still counted in sats.
  collateralToken: { name: "Coinbase Wrapped BTC", symbol: "cbBTC", decimals: 8 },
  lpToken: { name: "Sablehood Pool Share", symbol: "sLP" },
  // Black and lime, dark only, flat ink (no glows, gradients or translucent overlays). docs/design/DESIGN.md section 2.
  // Neutrals are one green-black ramp taken from the lime's hue. Roles: sable ground, moss raised panels, peat fields,
  // wells, table heads and the active nav row, seam decorative hairlines only (never a control edge), rule control
  // borders (3:1 on sable and moss), bone text and the bone button fill, lichen secondary text, gild the lime
  // underprint (a field with content in it, or the one primary action per screen), ink text on lime, bark secondary
  // text on lime. rise gains/agree, ember losses/disagree, lamp countdowns/single RPC, frost verified: data meanings only.
  // globals.css @theme mirrors these values; test/misc.test.ts checks drift and contrast.
  theme: {
    sable: "#0a0b08", moss: "#13160f", peat: "#1c2016", seam: "#2c3322", rule: "#646e57",
    bone: "#eceee3", lichen: "#9ca290", gild: "#c6ff3d", ink: "#0a0b08", bark: "#3a4a08",
    rise: "#3ee08f", ember: "#ff6a45", lamp: "#ffb547", frost: "#6ee7d8",
    fonts: { display: "Libre Franklin", ui: "Libre Franklin", mono: "Martian Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;

export type Brand = typeof brand;
