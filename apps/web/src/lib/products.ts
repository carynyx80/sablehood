import { getDeployment, type Deployment } from "./deployments";
import { POOL_CONTRACT_NAMES, TRADE_CONTRACT_NAMES } from "./perps/addresses";
import { currentStage, gateOpen, type StageContext } from "./stage";

// The parts that ship after stage 1. Their routes are always served: the working screen where the part is live,
// otherwise a product preview with no figures (see features/preview).

/** Contracts the bridge screen reads (names as written in deployments/<chainId>.json). */
export const BRIDGE_CONTRACT_NAMES = ["BtcHeaderRelay", "DepositRegistry", "SableBridge", "SableSats", "ReserveLedger"] as const;

export type Product = "bridge" | "trade" | "pool";

/**
 * `stage`: the build stage that must be switched on as well, or null when the part goes live as soon as its
 * contracts are in the deployment. Trade and Provide run on the perps' own collateral token (read from
 * SablePerps), so they do not wait for the bridge or its stage.
 */
export const PRODUCTS: Record<Product, { stage: 2 | 3 | null; contracts: readonly string[] }> = {
  bridge: { stage: 2, contracts: BRIDGE_CONTRACT_NAMES },
  trade: { stage: null, contracts: TRADE_CONTRACT_NAMES },
  pool: { stage: null, contracts: POOL_CONTRACT_NAMES },
};

export function isProduct(key: string): key is Product {
  return key in PRODUCTS;
}

/** Every contract a product needs is recorded in the deployment for the active chain. */
export function productDeployed(p: Product, deployment: Deployment | null = getDeployment()): boolean {
  return Boolean(deployment) && PRODUCTS[p].contracts.every((n) => deployment!.contracts[n]);
}

/** A product is live when its contracts are deployed and, where it has one, its stage is switched on in this build. */
export function productLive(p: Product, ctx: StageContext = currentStage, deployment: Deployment | null = getDeployment()): boolean {
  const stage = PRODUCTS[p].stage;
  return (stage === null || gateOpen(stage, ctx)) && productDeployed(p, deployment);
}
