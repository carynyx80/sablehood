import type { Address } from "viem";
import type { Deployment } from "@/lib/deployments";

/** Resolved addresses for the named contracts, plus the names the deployment file does not list. */
export interface Resolved<N extends string> {
  addresses: Partial<Record<N, Address>>;
  missing: N[];
}

export function resolveContracts<N extends string>(deployment: Deployment | null, names: readonly N[]): Resolved<N> {
  const addresses: Partial<Record<N, Address>> = {};
  const missing: N[] = [];
  for (const n of names) {
    const a = deployment?.contracts[n]?.address;
    if (a) addresses[n] = a;
    else missing.push(n);
  }
  return { addresses, missing };
}

/** Key for per-account browser storage: chain, vault and account, all lowercase. */
export function storageScope(chainId: number, vault: Address, account: Address): string {
  return `${chainId}:${vault.toLowerCase()}:${account.toLowerCase()}`;
}
