// Spot venue configuration for GET /v1/spot/quote. A venue is used only when `verified` is true, i.e.
// the Quoter address was confirmed against the official Uniswap deployments page and `cast code` (V19)
// and logged in docs/verification-log.md. No venue is verified from this build environment (the chain
// was unreachable), so the table is empty and the route answers 501 not-configured.
import type { Address } from "viem";
import type { Sourced } from "@sablehood/config";

export interface SpotVenue {
  name: string;
  quoterV2: Sourced<Address>;
  /** fee tiers to try (hundredths of a bip), from the V18 pool survey */
  feeTiers: number[];
  /** intermediate tokens for 2-hop routes (verified addresses only) */
  hubs: Address[];
  /** tokens quotes may be requested for (verified addresses only) */
  tokens: Address[];
}

export const SPOT_VENUES: Record<number, SpotVenue[]> = { 4663: [], 46630: [] };
