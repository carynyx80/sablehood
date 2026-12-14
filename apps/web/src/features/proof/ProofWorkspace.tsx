"use client";

import { SeamPanel } from "@/components/seams/SeamPanel";
import type { Deployment } from "@/lib/deployments";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const PROOF_CONTRACTS = ["WotsVerifier", "SableVault", "SableVerifierRouter"];

export interface ProofWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/**
 * Seam for the proof screen. The wiring step replaces this body with the live flows
 * (see docs/phases/web-foundation.md). Until then it renders the honest composition state.
 */
export function ProofWorkspace({ deployment }: ProofWorkspaceProps) {
  return <SeamPanel seam="proof" contracts={PROOF_CONTRACTS} deployment={deployment} />;
}
