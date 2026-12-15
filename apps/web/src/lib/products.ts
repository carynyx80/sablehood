import { getDeployment, type Deployment } from "./deployments";
import { POOL_CONTRACT_NAMES, TRADE_CONTRACT_NAMES } from "./perps/addresses";
import { currentStage, gateOpen, type StageContext } from "./stage";

// The parts that ship after stage 1. Their routes are always served: the working screen where the part is live,
// otherwise a product preview with no figures (see features/preview).

/** Contracts the bridge screen reads (names as written in deployments/<chainId>.json). */
export const BRIDGE_CONTRACT_NAMES = ["BtcHeaderRelay", "DepositRegistry", "SableBridge", "SableSats", "ReserveLedger"] as const;

export type Product = "bridge" | "trade" | "pool";

export const PRODUCTS: Record<Product, { stage: 2 | 3; contracts: readonly string[] }> = {
  bridge: { stage: 2, contracts: BRIDGE_CONTRACT_NAMES },
  trade: { stage: 3, contracts: TRADE_CONTRACT_NAMES },
  pool: { stage: 3, contracts: POOL_CONTRACT_NAMES },
};

export function isProduct(key: string): key is Product {
  return key in PRODUCTS;
}

/** Every contract a product needs is recorded in the deployment for the active chain. */
export function productDeployed(p: Product, deployment: Deployment | null = getDeployment()): boolean {
  return Boolean(deployment) && PRODUCTS[p].contracts.every((n) => deployment!.contracts[n]);
}

/** A product is live when its stage is switched on in this build and its contracts are deployed. */
export function productLive(p: Product, ctx: StageContext = currentStage, deployment: Deployment | null = getDeployment()): boolean {
  return gateOpen(PRODUCTS[p].stage, ctx) && productDeployed(p, deployment);
}
