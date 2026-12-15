import { MARKETS } from "@/config";
import type { MarketConfig } from "@sablehood/config/markets";
import { RAW_MARKET_OVERRIDES } from "@/generated/market-overrides";

export type { MarketConfig };

/**
 * Market list this build trusts for a chain. The shared config (packages/config/src/markets.ts) is the
 * source; a local end-to-end build may replace it with the list its own stack verified
 * (scripts/bundle-deployments.mjs, MARKET_OVERRIDES_FILE; never for mainnet).
 */
export function configuredMarkets(chainId: number): MarketConfig[] {
  const o = RAW_MARKET_OVERRIDES[String(chainId)];
  if (Array.isArray(o)) return o as MarketConfig[];
  return MARKETS[chainId] ?? [];
}

export type MarketBlock =
  | "notInConfig" // listed on chain, but this build has no config entry for it
  | "configDisabled" // config entry is disabled until its V-items pass
  | "feedUnverified" // config feed missing or not marked verified
  | "feedMismatch" // on-chain feed differs from the verified config feed
  | "kindMismatch";

export interface OnChainFeeds {
  name: string;
  inverse: boolean;
  primaryFeed: string;
  secondaryFeed: string;
}

const ZERO = "0x0000000000000000000000000000000000000000";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Whether new orders may be offered for an on-chain market. Trading is offered only when the config entry
 * exists, is enabled, its feeds are verified, and they are exactly the feeds the oracle reads on chain.
 * Closing an existing position is never blocked here (only the oracle status gates closes).
 */
export function marketBlock(m: OnChainFeeds, cfg: MarketConfig | undefined): MarketBlock | null {
  if (!cfg) return "notInConfig";
  if (!cfg.enabled) return "configDisabled";
  if ((cfg.kind === "inverse") !== m.inverse) return "kindMismatch";
  if (!cfg.primaryFeed || !cfg.primaryFeed.verified) return "feedUnverified";
  if (!same(cfg.primaryFeed.value, m.primaryFeed)) return "feedMismatch";
  if (cfg.secondaryFeed) {
    if (!cfg.secondaryFeed.verified) return "feedUnverified";
    if (!same(cfg.secondaryFeed.value, m.secondaryFeed)) return "feedMismatch";
  } else if (!same(m.secondaryFeed, ZERO)) {
    return "feedMismatch";
  }
  return null;
}
