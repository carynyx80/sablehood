// Every user-visible string, colour, logo path, domain, link, ticker and the sats-token name.
// Crypto domain tags (sablehood/v1/...) are frozen constants and deliberately NOT here.
export const brand = {
  name: "Sablehood",
  ticker: "$SABLE",
  tagline: "Hold Bitcoin. Trade the world. Keep the keys quiet.",
  domain: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  links: { x: "", github: "", docs: "/docs" },
  logo: { mark: "/brand/sablehood-mark.svg", og: "/brand/og.png" },
  satsToken: { name: "Sable Sats", symbol: "sbSATS", decimals: 0 },
  lpToken: { name: "Sablehood Pool Share", symbol: "sLP" },
  theme: {
    sable: "#0a0a0c", pelt: "#131317", stone: "#1c1c22", bone: "#ece6da", ash: "#8c877e",
    gild: "#e3b45f", frost: "#8fd8e8", rise: "#5ed39a", ember: "#ff5d5d", lamp: "#f2c66d",
    fonts: { display: "Instrument Serif", ui: "Geist", mono: "Geist Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;

export type Brand = typeof brand;
