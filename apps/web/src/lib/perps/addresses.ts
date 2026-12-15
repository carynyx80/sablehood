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
  /** Collateral token recorded by the stage-3 deploy (`params.sats`), when the record is bundled. */
  collateral?: Address;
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
    ...(d.perps?.collateral ? { collateral: d.perps.collateral } : {}),
    fromBlock: blockOf(d, TRADE_CONTRACT_NAMES),
  };
}

export interface PoolAddresses {
  pool: Address;
  perps: Address;
  riskConfig: Address;
  collateral?: Address;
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
    ...(d.perps?.collateral ? { collateral: d.perps.collateral } : {}),
    fromBlock: blockOf(d, POOL_CONTRACT_NAMES),
  };
}

/**
 * The collateral token read from chain is the one the deployment recorded. True while nothing is recorded (local
 * stacks) or nothing has been read yet; signing is refused on a mismatch.
 */
export function collateralMatches(recorded: Address | undefined, onChain: Address | null | undefined): boolean {
  return !recorded || !onChain || recorded.toLowerCase() === onChain.toLowerCase();
}
