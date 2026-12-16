"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { copy } from "@/config";
import { isActive, NAV_GROUPS, type NavItem } from "@/lib/nav";
import { IconChevronLeft, IconChevronRight } from "../icons";
import { Mark, Wordmark } from "../ui/Mark";
import { cx } from "../ui/cx";
import { RailTooltip } from "./RailTooltip";
import { GitHubLink, SoundToggle, XLink } from "./ShellControls";

export const SIDEBAR_KEY = "shell:sidebar";
export const SIDEBAR_EXPANDED = 232;
export const SIDEBAR_RAIL = 64;
// Shell motion stays on motion/react (DESIGN.md section 7): 200 ms out-expo, no spring.
export const sidebarSpring = { type: "tween", duration: 0.2, ease: [0.16, 1, 0.3, 1] } as const;

function NavList({ items, rail, onNavigate }: { items: NavItem[]; rail: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const groups = NAV_GROUPS.map((g) => ({ g, list: items.filter((i) => i.group === g) })).filter((x) => x.list.length > 0);
  return (
    <div className="flex flex-col gap-1">
      {groups.map(({ g, list }, gi) => (
        <div key={g} role="group" aria-labelledby={g === "launch" ? undefined : `nav-group-${g}`} aria-label={g === "launch" ? copy.nav.groups.launch : undefined}>
          {g !== "launch" && (
            <p
              id={`nav-group-${g}`}
              className={cx("nav-group type-label relative flex h-8 items-end pr-3 pl-5 pb-1.5 text-lichen", gi > 0 && "mt-3")}
            >
              <span className="sb-label">{copy.nav.groups[g]}</span>
              <span className="nav-group-rule absolute inset-x-3 bottom-3 h-px bg-seam" aria-hidden />
            </p>
          )}
          <ul className="flex flex-col gap-0.5">
            {list.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <li key={item.key}>
                  <RailTooltip label={item.soon ? `${item.label} (${copy.nav.soon.toLowerCase()})` : item.label} enabled={rail}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-label={rail ? (item.soon ? `${item.label} ${copy.nav.soon}` : item.label) : undefined}
                      aria-current={active ? "page" : undefined}
                      data-nav={item.key}
                      data-soon={item.soon ? "true" : undefined}
                      className={cx(
                        "group relative flex min-h-10 items-center gap-3 rounded-control pr-3 pl-5 text-[0.9375rem] transition-colors duration-150",
                        active ? "bg-peat font-semibold text-bone" : "font-medium text-bone",
                      )}
                    >
                      {/* Active: peat fill and a 6 px lime square before the label (a leading mark, not a side bar). */}
                      {active && <span className="absolute top-1/2 left-2 size-1.5 -translate-y-1/2 bg-gild" aria-hidden />}
                      <span className={cx("relative grid w-6 shrink-0 place-items-center transition-colors duration-150", active ? "text-bone" : "text-lichen group-hover:text-bone")}>
                        <Icon />
                        {item.soon && <span className="nav-soon-dot absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-lichen" aria-hidden />}
                      </span>
                      <span className="sb-label min-w-0 truncate">
                        <span className={cx(!active && "u-draw")}>{item.label}</span>
                      </span>
                      {item.soon && <span className="sb-label type-label ml-auto text-lichen">{copy.nav.soon}</span>}
                    </Link>
                  </RailTooltip>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Persistent sidebar for ≥ 768 px: an icon rail on tablets, collapsible 248 to 76 px on desktop. */
export function Sidebar({
  items,
  collapsed,
  isDesktop,
  mounted,
  onToggle,
}: {
  items: NavItem[];
  collapsed: boolean;
  isDesktop: boolean;
  mounted: boolean;
  onToggle: () => void;
}) {
  const rail = mounted && (!isDesktop || collapsed);
  const width = isDesktop && !collapsed ? SIDEBAR_EXPANDED : SIDEBAR_RAIL;
  return (
    <motion.aside
      aria-label={copy.nav.primaryLabel}
      data-testid="sidebar"
      data-collapsed={rail ? "true" : "false"}
      className="sidebar sticky top-0 hidden h-dvh shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-seam bg-sable md:flex"
      initial={false}
      animate={mounted ? { width } : undefined}
      transition={sidebarSpring}
    >
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-seam px-[17px]">
        <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label={copy.shell.homeLink}>
          <Mark size={30} className="shrink-0" />
          <span className="sb-label">
            <Wordmark />
          </span>
        </Link>
      </div>
      <nav className="flex-1 px-2 py-3">
        <NavList items={items} rail={rail} />
      </nav>
      <div className="sb-controls mx-2 mb-3 flex gap-1 border-t border-seam pt-3">
        <RailTooltip label={copy.shell.sound} enabled={rail} className="min-w-0 flex-1">
          <SoundToggle compact className="justify-center px-0" />
        </RailTooltip>
        <XLink className="min-w-0 flex-1 justify-center px-0" compact />
        <GitHubLink className="min-w-0 flex-1 justify-center px-0" compact />
        <RailTooltip label={`${collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse}. ${copy.shell.shortcutHint}`} enabled={rail} className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onToggle}
            data-testid="sidebar-toggle"
            title={`${collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse}. ${copy.shell.shortcutHint}`}
            aria-label={collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse}
            aria-keyshortcuts="["
            aria-expanded={isDesktop ? !collapsed : false}
            className="flex min-h-11 w-full items-center justify-center rounded-control text-lichen transition-colors hover:bg-peat hover:text-bone"
          >
            {collapsed || !isDesktop ? <IconChevronRight /> : <IconChevronLeft />}
          </button>
        </RailTooltip>
      </div>
    </motion.aside>
  );
}

/** Tablet (768–1023 px): the rail expands as an overlay above the content. */
export function SidebarOverlay({ items, open, onClose }: { items: NavItem[]; open: boolean; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] hidden md:block lg:hidden" data-testid="sidebar-overlay">
          <motion.button
            type="button"
            aria-label={copy.shell.close}
            className="absolute inset-0 bg-sable/80"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={copy.nav.primaryLabel}
            className="sb-overlay absolute inset-y-0 left-0 flex w-[232px] flex-col border-r border-rule bg-sable shadow-float"
            initial={{ x: -260 }}
            animate={{ x: 0 }}
            exit={{ x: -260 }}
            transition={sidebarSpring}
          >
            <div className="flex h-14 items-center gap-2.5 border-b border-seam px-[17px]">
              <Mark size={30} />
              <Wordmark />
            </div>
            <nav className="flex-1 overflow-y-auto overscroll-contain px-2 py-3">
              <NavList items={items} rail={false} onNavigate={onClose} />
            </nav>
            <div className="mx-2 mb-3 flex flex-col border-t border-seam pt-3">
              <SoundToggle />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
