// Every user-visible string, colour, logo path, domain, link, ticker and the sats-token name.
// Crypto domain tags (sablehood/v1/...) are frozen constants and deliberately NOT here.
export const brand = {
  name: "Sablehood",
  ticker: "$SABLE",
  tagline: "Launch, hold and trade, all in BTC.",
  domain: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  links: { x: "", github: "", docs: "/docs" },
  logo: { mark: "/brand/sablehood-mark.svg", og: "/brand/og.png" },
  satsToken: { name: "Sable Sats", symbol: "sbSATS", decimals: 0 },
  // Collateral of Trade and Provide on Robinhood Chain: SablePerps.sats() and SablePool.asset() are this token.
  // 8 decimals, so one base unit is one satoshi and every amount is still counted in sats.
  collateralToken: { name: "Coinbase Wrapped BTC", symbol: "cbBTC", decimals: 8 },
  lpToken: { name: "Sablehood Pool Share", symbol: "sLP" },
  // Black and lime, dark only, flat ink (no glows or gradients). Roles: sable ground (true black), pelt raised panels,
  // stone fields and wells, bone text, ash secondary text, gild lime used as a flat slab with black text on it.
  // frost verified/post-quantum, rise gains, ember losses/burned, lamp countdowns: data meanings only.
  theme: {
    sable: "#000000", pelt: "#121212", stone: "#1c1c1c", bone: "#ecece4", ash: "#8f8f87",
    gild: "#c6ff3d", frost: "#6ee7d8", rise: "#3ee08f", ember: "#ff6a45", lamp: "#ffb547",
    onAccent: "#000000",
    fonts: { display: "Archivo", ui: "Archivo", mono: "Geist Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;

export type Brand = typeof brand;
