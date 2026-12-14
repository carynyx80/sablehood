"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const BRIDGE_CONTRACTS = ["BtcHeaderRelay", "DepositRegistry", "SableBridge", "SableSats"];

export interface BridgeWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the bridge screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function BridgeWorkspace({ deployment }: BridgeWorkspaceProps) {
  return <SeamPanel seam="bridge" contracts={BRIDGE_CONTRACTS} deployment={deployment} />;
}
