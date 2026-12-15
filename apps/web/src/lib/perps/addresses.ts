import type { Deployment } from "@/lib/deployments";

export type Address = `0x${string}`;

/** Contracts the trade screen reads (names as written in deployments/<chainId>.json by DeployStage3). */
export const TRADE_CONTRACT_NAMES = ["SablePerps", "SablePerpsViews", "SableOracle", "SableRiskConfig", "SablePool"] as const;
export const POOL_CONTRACT_NAMES = ["SablePool", "SablePerps", "SableRiskConfig"] as const;

export interface PerpsAddresses {
  perps: Address;
  views: Address;
  oracle: Address;
  riskConfig: Address;
  pool: Address;
  /** Deploy block recorded in the deployments file (event scans start here), else 0. */
  fromBlock: bigint;
}

function blockOf(d: Deployment, names: readonly string[]): bigint {
  const blocks = names.map((n) => d.contracts[n]?.block).filter((b): b is string => b !== undefined && /^\d+$/.test(b));
  return blocks.length ? blocks.map(BigInt).reduce((a, b) => (b < a ? b : a)) : 0n;
}

/** Addresses of the stage-3 contracts, or null when any of them is missing from the deployment. */
export function perpsAddresses(d: Deployment | null): PerpsAddresses | null {
  if (!d) return null;
  const c = d.contracts;
  if (!TRADE_CONTRACT_NAMES.every((n) => c[n])) return null;
  return {
    perps: c.SablePerps!.address,
    views: c.SablePerpsViews!.address,
    oracle: c.SableOracle!.address,
    riskConfig: c.SableRiskConfig!.address,
    pool: c.SablePool!.address,
    fromBlock: blockOf(d, TRADE_CONTRACT_NAMES),
  };
}

export interface PoolAddresses {
  pool: Address;
  perps: Address;
  riskConfig: Address;
  fromBlock: bigint;
}

export function poolAddresses(d: Deployment | null): PoolAddresses | null {
  if (!d) return null;
  const c = d.contracts;
  if (!POOL_CONTRACT_NAMES.every((n) => c[n])) return null;
  return {
    pool: c.SablePool!.address,
    perps: c.SablePerps!.address,
    riskConfig: c.SableRiskConfig!.address,
    fromBlock: blockOf(d, POOL_CONTRACT_NAMES),
  };
}
