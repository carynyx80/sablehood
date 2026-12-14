import type { Sourced } from "./sources";

export interface MarketConfig {
  id: string; // e.g. "BTC-USD", "NVDA-BTC"
  kind: "inverse" | "linear";
  primaryFeed: Sourced<`0x${string}`> | null; // V13 / V6
  secondaryFeed: Sourced<`0x${string}`> | null; // V17
  marketHours: boolean; // stocks: true (V15)
  enabled: boolean; // false until V13/V14/V15/V17/V28 pass and are logged
}

// BTC-USD needs a verified BTC/USD feed (V13). Not verified from this build environment, so: disabled.
// Stock markets require V6/V14/V15 and legal review V28. None listed until then.
export const MARKETS: Record<number, MarketConfig[]> = {
  4663: [{ id: "BTC-USD", kind: "inverse", primaryFeed: null, secondaryFeed: null, marketHours: false, enabled: false }],
  46630: [{ id: "BTC-USD", kind: "inverse", primaryFeed: null, secondaryFeed: null, marketHours: false, enabled: false }],
};
