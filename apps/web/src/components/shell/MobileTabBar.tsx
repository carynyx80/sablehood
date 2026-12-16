"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { copy } from "@/config";
import { isActive, type NavItem } from "@/lib/nav";
import { IconMore } from "../icons";
import { cx } from "../ui/cx";

const slab = { type: "tween", duration: 0.2, ease: [0.16, 1, 0.3, 1] } as const;

/** Bottom tab bar under 768 px: a black bar on the bottom edge with three primary destinations and More. */
export function MobileTabBar({ tabs, onMore, moreOpen }: { tabs: NavItem[]; onMore: () => void; moreOpen: boolean }) {
  const pathname = usePathname();
  const cell =
    "relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-control text-[0.75rem] font-semibold transition-colors duration-150";
  return (
    <nav
      aria-label={copy.nav.primaryLabel}
      data-testid="tabbar"
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-seam bg-sable px-2 pt-1.5 pb-[calc(var(--safe-bottom)+6px)] md:hidden"
      style={{ paddingLeft: "max(0.5rem, var(--safe-left))", paddingRight: "max(0.5rem, var(--safe-right))" }}
    >
      <ul className="mx-auto flex max-w-md items-stretch gap-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = isActive(pathname, t.href);
          return (
            <li key={t.key} className="flex flex-1">
              <Link href={t.href} aria-current={active ? "page" : undefined} className={cx(cell, active ? "text-bone" : "text-lichen")}>
                {active && <motion.span layoutId="tab-active" className="absolute inset-0 rounded-control bg-peat" transition={slab} />}
                {active && <span className="absolute top-1.5 left-1/2 size-1.5 -translate-x-1/2 bg-gild" aria-hidden />}
                <Icon className="relative" />
                <span className="relative">{t.label}</span>
              </Link>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button
            type="button"
            onClick={onMore}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            data-testid="tab-more"
            className={cx(cell, moreOpen ? "bg-peat text-bone" : "text-lichen")}
          >
            <IconMore />
            <span>{copy.nav.more}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
