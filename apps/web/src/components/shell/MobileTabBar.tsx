"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { copy } from "@/config";
import { isActive, type NavItem } from "@/lib/nav";
import { IconMore } from "../icons";
import { cx } from "../ui/cx";

const slab = { type: "spring", stiffness: 480, damping: 36 } as const;

/** Bottom tab bar under 768 px: a black bar on the bottom edge with three primary destinations and More. */
export function MobileTabBar({ tabs, onMore, moreOpen }: { tabs: NavItem[]; onMore: () => void; moreOpen: boolean }) {
  const pathname = usePathname();
  const cell =
    "relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-field text-[0.75rem] font-semibold [font-stretch:87%] transition-colors";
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
              <Link href={t.href} aria-current={active ? "page" : undefined} className={cx(cell, active ? "text-on-accent" : "text-ash")}>
                {active && <motion.span layoutId="tab-active" className="absolute inset-0 rounded-field bg-gild" transition={slab} />}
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
            className={cx(cell, moreOpen ? "bg-bone text-on-accent" : "text-ash")}
          >
            <IconMore />
            <span>{copy.nav.more}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
