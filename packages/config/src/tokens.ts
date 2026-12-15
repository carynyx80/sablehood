import type { Sourced } from "./sources";
import { SOURCES } from "./sources";

export interface TokenConfig {
  symbol: string;
  name: string;
  /** null = not verified; read decimals() on-chain at runtime. */
  decimals: number | null;
  address: Sourced<`0x${string}`>;
  kind: "native" | "erc20" | "stock" | "sats";
  /** Stock Tokens only: Chainlink USD feed (V6). */
  usdFeed?: Sourced<`0x${string}`>;
  warnings?: string[];
}

const asOf = "2026-12-14";

// Mainnet WETH/USDG carried from the prior research (spec section 2), NOT re-verified here (V2).
// The UI must treat unverified entries as unavailable for signing until verified === true.
export const TOKENS: Record<number, TokenConfig[]> = {
  4663: [
    { symbol: "WETH", name: "Wrapped Ether", decimals: null, kind: "erc20",
      address: { value: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", sourceUrl: SOURCES.rhTokenContracts, asOf, verified: false, vItem: "V2" } },
    { symbol: "USDG", name: "USDG", decimals: null, kind: "erc20",
      address: { value: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", sourceUrl: SOURCES.rhTokenContracts, asOf, verified: false, vItem: "V2" } },
  ],
  46630: [],
};

/**
 * Stock Token allowlist. The official Token Contracts page is the ONLY allowed source (V5).
 * Empty until verified: this build environment could not reach it. Never fill from memory.
 */
export const STOCK_TOKENS: Record<number, TokenConfig[]> = { 4663: [], 46630: [] };
