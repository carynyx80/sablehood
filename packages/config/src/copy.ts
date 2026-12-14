// Long-form UI copy. Written fresh. Calm, precise, short sentences. No profit talk.
import { brand } from "./brand";

export const copy = {
  badges: {
    unaudited: "Unaudited",
    custodialBridge: "Custodial bridge",
  },
  hero: {
    title: brand.tagline,
    sub: `${brand.name} keeps Bitcoin working on ${brand.chain.name}. Withdrawals from the vault need your wallet and a one-time hash key.`,
  },
} as const;
