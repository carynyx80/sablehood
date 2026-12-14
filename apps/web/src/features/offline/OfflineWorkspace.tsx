"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const OFFLINE_CONTRACTS: string[] = [];

export interface OfflineWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the offline screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function OfflineWorkspace({ deployment }: OfflineWorkspaceProps) {
  return <SeamPanel seam="offline" contracts={OFFLINE_CONTRACTS} deployment={deployment} />;
}
