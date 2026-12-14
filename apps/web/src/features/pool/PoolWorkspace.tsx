"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const POOL_CONTRACTS = ["SablePool", "SablePerps"];

export interface PoolWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the pool screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function PoolWorkspace({ deployment }: PoolWorkspaceProps) {
  return <SeamPanel seam="pool" contracts={POOL_CONTRACTS} deployment={deployment} />;
}
