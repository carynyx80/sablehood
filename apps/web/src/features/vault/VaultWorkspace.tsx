"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const VAULT_CONTRACTS = ["SableVault", "WotsVerifier", "SableKeys"];

export interface VaultWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the vault screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function VaultWorkspace({ deployment }: VaultWorkspaceProps) {
  return <SeamPanel seam="vault" contracts={VAULT_CONTRACTS} deployment={deployment} />;
}
