"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const STAKE_CONTRACTS = ["SableStaking", "SableBuyback", "SableFeeRouter"];

export interface StakeWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the stake screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function StakeWorkspace({ deployment }: StakeWorkspaceProps) {
  return <SeamPanel seam="stake" contracts={STAKE_CONTRACTS} deployment={deployment} />;
}
