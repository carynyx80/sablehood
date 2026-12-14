"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { copy } from "@/config";
import { isActive, type NavItem } from "@/lib/nav";
import { IconMore } from "../icons";
import { cx } from "../ui/cx";

/** Bottom tab bar under 768 px: three primary destinations and More. */
export function MobileTabBar({ tabs, onMore, moreOpen }: { tabs: NavItem[]; onMore: () => void; moreOpen: boolean }) {
  const pathname = usePathname();
  const cell = "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[0.72rem]";
  return (
    <nav
      aria-label={copy.nav.primaryLabel}
      data-testid="tabbar"
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-seam bg-pelt/92 px-2 pt-1.5 pb-[calc(var(--safe-bottom)+6px)] backdrop-blur-md md:hidden"
      style={{ paddingLeft: "max(0.5rem, var(--safe-left))", paddingRight: "max(0.5rem, var(--safe-right))" }}
    >
      <ul className="flex items-stretch gap-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = isActive(pathname, t.href);
          return (
            <li key={t.key} className="flex flex-1">
              <Link href={t.href} aria-current={active ? "page" : undefined} className={cx(cell, active ? "text-gild" : "text-ash")}>
                <Icon />
                <span className={active ? "text-bone" : undefined}>{t.label}</span>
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
            className={cx(cell, moreOpen ? "text-gild" : "text-ash")}
          >
            <IconMore />
            <span>{copy.nav.more}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
