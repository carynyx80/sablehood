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
  // Light and airy. Roles: sable canvas · pelt surface · stone inset · bone ink · ash muted · gild primary accent ·
  // frost verified/post-quantum · rise gains · ember losses/burned · lamp warnings · pastels for washes only.
  theme: {
    sable: "#f6f7fb", pelt: "#ffffff", stone: "#eef0f6", bone: "#12152b", ash: "#596079",
    gild: "#5747e6", frost: "#0a7186", rise: "#06774f", ember: "#c92646", lamp: "#9c5800",
    onAccent: "#ffffff",
    pastel: { lilac: "#ebe8ff", mint: "#dcf5ea", peach: "#ffe9de", sky: "#e0efff", butter: "#fff3d4" },
    sun: "#ffc8ae", // illustration only (the mark), never behind text
    fonts: { display: "Fraunces", ui: "Plus Jakarta Sans", mono: "Geist Mono" },
  },
  chain: { id: 4663, testnetId: 46630, name: "Robinhood Chain" },
  audit: { reportUrl: null as string | null },
  custody: { model: "2-of-3 multisig", descriptorUrl: "" },
} as const;

export type Brand = typeof brand;
