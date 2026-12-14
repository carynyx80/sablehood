// Which contracts the indexer follows, with which ABI. Generated ABIs are preferred; the hand-written
// pending ABIs (packages/abi/src/pending) are used only for contracts that have no artifact yet.
import type { Abi } from "viem";
import * as abi from "@sablehold/abi";
import type { Deployments } from "@sablehold/abi";
import { HANDLERS } from "./projections";
import type { IndexedContract } from "./engine";

const PENDING: Record<string, Abi> = {
  SableVault: abi.PendingSableVaultAbi as Abi,
  SableVerifierRouter: abi.PendingSableVerifierRouterAbi as Abi,
  SableKeys: abi.PendingSableKeysAbi as Abi,
  SablePerps: abi.PendingSablePerpsAbi as Abi,
};

export function abiFor(name: string): { abi: Abi; pending: boolean } | null {
  const generated = (abi as Record<string, unknown>)[`${name}Abi`];
  if (Array.isArray(generated)) return { abi: generated as Abi, pending: false };
  const p = PENDING[name];
  return p ? { abi: p, pending: true } : null;
}

export function indexedContracts(d: Deployments | null): { contracts: IndexedContract[]; pending: string[] } {
  if (!d) return { contracts: [], pending: [] };
  const contracts: IndexedContract[] = [];
  const pending: string[] = [];
  for (const name of Object.keys(HANDLERS)) {
    const dep = d.contracts[name];
    const a = abiFor(name);
    if (!dep || !a) continue;
    contracts.push({ name, address: dep.address.toLowerCase(), abi: a.abi });
    if (a.pending) pending.push(name);
  }
  return { contracts, pending };
}
