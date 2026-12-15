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
  // Black and lime, dark only. Roles: sable canvas · pelt surface · stone inset · bone ink · ash muted · gild lime accent ·
  // frost verified/post-quantum · rise gains · ember losses/burned · lamp warnings · pastel = deep tinted grounds (never text).
  theme: {
    sable: "#050505", pelt: "#0e0f0d", stone: "#161815", bone: "#f3f5ee", ash: "#9a9f93",
    gild: "#c6ff3d", gildDeep: "#a6e01a", frost: "#6ee7d8", rise: "#3ee08f", ember: "#ff6a45", lamp: "#ffb547",
    onAccent: "#050505",
    pastel: { lilac: "#11160a", mint: "#0a1710", peach: "#1b0f0b", sky: "#0a1616", butter: "#19140a" },
    sun: "#e6ffa8", // illustration only (glow highlights), never behind text
    fonts: { display: "Geist", ui: "Geist", mono: "Geist Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;

export type Brand = typeof brand;
