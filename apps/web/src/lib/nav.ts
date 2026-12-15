import type { ComponentType, SVGProps } from "react";
import { copy, launchCopy } from "@/config";
import {
  IconBridge,
  IconContracts,
  IconDocs,
  IconLaunch,
  IconPool,
  IconPortfolio,
  IconProof,
  IconReserves,
  IconScan,
  IconSpot,
  IconStake,
  IconStatus,
  IconTrade,
  IconVault,
} from "@/components/icons";
import { getDeployment, type Deployment } from "./deployments";
import { isProduct, productLive } from "./products";
import { gateOpen, ROUTE_GATES, type StageContext, currentStage } from "./stage";

export type NavGroup = "launch" | "markets" | "hold" | "verify" | "learn";

export interface NavItem {
  key: string;
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  group: NavGroup;
  /** Served as a product preview: its contracts are not deployed on this network yet. */
  soon?: boolean;
}

// Sidebar order: the launchpad is the main product, so Launch comes first, then the markets, holding, the
// verification tools and the docs. Stake sits with holding and only appears with a token address.
const ALL: Omit<NavItem, "soon">[] = [
  { key: "launch", href: "/launch", label: launchCopy.nav, icon: IconLaunch, group: "launch" },
  { key: "spot", href: "/spot", label: copy.nav.spot, icon: IconSpot, group: "markets" },
  { key: "trade", href: "/trade", label: copy.nav.trade, icon: IconTrade, group: "markets" },
  { key: "pool", href: "/pool", label: copy.nav.pool, icon: IconPool, group: "markets" },
  { key: "bridge", href: "/bridge", label: copy.nav.bridge, icon: IconBridge, group: "markets" },
  { key: "vault", href: "/vault", label: copy.nav.vault, icon: IconVault, group: "hold" },
  { key: "portfolio", href: "/portfolio", label: copy.nav.portfolio, icon: IconPortfolio, group: "hold" },
  { key: "reserves", href: "/reserves", label: copy.nav.reserves, icon: IconReserves, group: "hold" },
  { key: "stake", href: "/stake", label: copy.nav.stake, icon: IconStake, group: "hold" },
  { key: "scan", href: "/scan", label: copy.nav.scan, icon: IconScan, group: "verify" },
  { key: "proof", href: "/proof", label: copy.nav.proof, icon: IconProof, group: "verify" },
  { key: "contracts", href: "/contracts", label: copy.nav.contracts, icon: IconContracts, group: "verify" },
  { key: "status", href: "/status", label: copy.nav.status, icon: IconStatus, group: "verify" },
  { key: "docs", href: "/docs", label: copy.nav.docs, icon: IconDocs, group: "learn" },
];

export const NAV_GROUPS: NavGroup[] = ["launch", "markets", "hold", "verify", "learn"];

/** Every route this build serves, in sidebar order. Bridge, Trade and Provide always appear; "soon" until live. */
export function navItems(ctx: StageContext = currentStage, deployment: Deployment | null = getDeployment()): NavItem[] {
  return ALL.flatMap((i) => {
    if (isProduct(i.key)) return [{ ...i, soon: !productLive(i.key, ctx, deployment) }];
    return gateOpen(ROUTE_GATES[i.key] ?? 1, ctx) ? [i] : [];
  });
}

/** Mobile bottom tabs: Launch, then the first two live entries of a preferred list, + More. */
export function tabItems(ctx: StageContext = currentStage, deployment: Deployment | null = getDeployment()): NavItem[] {
  const prefer = ["launch", "trade", "spot", "vault", "portfolio", "scan"];
  const enabled = navItems(ctx, deployment).filter((i) => !i.soon);
  return prefer
    .map((k) => enabled.find((i) => i.key === k))
    .filter((i): i is NavItem => Boolean(i))
    .slice(0, 3);
}

/** Routes that touch BTC deposits or withdrawals carry the "Custodial bridge" badge, always. */
export function isBridgeRelated(pathname: string): boolean {
  return /^\/(bridge|reserves)(\/|$)|^\/docs\/(bridge|reserves)$|^\/guides\/(deposit-btc|withdraw-btc|check-reserves)$/.test(
    pathname,
  );
}

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
