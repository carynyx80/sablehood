import type { Sourced } from "./sources";

// Uniswap v3-style venue addresses used by the spot desk (spec 5.2, V18/V19).
// Empty until verified against the official Uniswap deployments page and `cast code` on the chain.
// The spot desk refuses to quote against any entry whose address is not verified.
export interface DexConfig {
  name: string;
  factory: Sourced<`0x${string}`>;
  quoterV2: Sourced<`0x${string}`>;
  swapRouter02: Sourced<`0x${string}`>;
  permit2: Sourced<`0x${string}`> | null;
  /** Fee tiers in hundredths of a bip (Uniswap v3 units), e.g. 500 = 0.05%. */
  feeTiers: readonly number[];
  /** Tokens allowed as the middle hop of a two-hop route (addresses must be verified token entries). */
  hubSymbols: readonly string[];
}

export const DEX: Record<number, DexConfig[]> = { 4663: [], 46630: [] };
