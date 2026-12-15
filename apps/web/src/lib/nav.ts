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
import { gateOpen, ROUTE_GATES, type StageContext, currentStage } from "./stage";

export interface NavItem {
  key: string;
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

// Sidebar order: the launchpad is the main product, so Launch comes first; the rest keeps the section 13.4 order.
// Stake sits at the end and only appears with a token address.
const ALL: NavItem[] = [
  { key: "launch", href: "/launch", label: launchCopy.nav, icon: IconLaunch },
  { key: "trade", href: "/trade", label: copy.nav.trade, icon: IconTrade },
  { key: "spot", href: "/spot", label: copy.nav.spot, icon: IconSpot },
  { key: "pool", href: "/pool", label: copy.nav.pool, icon: IconPool },
  { key: "bridge", href: "/bridge", label: copy.nav.bridge, icon: IconBridge },
  { key: "vault", href: "/vault", label: copy.nav.vault, icon: IconVault },
  { key: "portfolio", href: "/portfolio", label: copy.nav.portfolio, icon: IconPortfolio },
  { key: "reserves", href: "/reserves", label: copy.nav.reserves, icon: IconReserves },
  { key: "scan", href: "/scan", label: copy.nav.scan, icon: IconScan },
  { key: "proof", href: "/proof", label: copy.nav.proof, icon: IconProof },
  { key: "contracts", href: "/contracts", label: copy.nav.contracts, icon: IconContracts },
  { key: "status", href: "/status", label: copy.nav.status, icon: IconStatus },
  { key: "docs", href: "/docs", label: copy.nav.docs, icon: IconDocs },
  { key: "stake", href: "/stake", label: copy.nav.stake, icon: IconStake },
];

export function navItems(ctx: StageContext = currentStage): NavItem[] {
  return ALL.filter((i) => gateOpen(ROUTE_GATES[i.key] ?? 1, ctx));
}

/** Mobile bottom tabs: Launch, then the first two available of a preferred list, + More. */
export function tabItems(ctx: StageContext = currentStage): NavItem[] {
  const prefer = ["launch", "trade", "spot", "vault", "portfolio", "scan"];
  const enabled = navItems(ctx);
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
