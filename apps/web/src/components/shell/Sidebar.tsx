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
import { ReplayIntroButton, SoundToggle, XLink } from "./ShellControls";

export const SIDEBAR_KEY = "shell:sidebar";
export const SIDEBAR_EXPANDED = 264;
export const SIDEBAR_RAIL = 76;
export const sidebarSpring = { type: "spring", stiffness: 380, damping: 36, mass: 0.9 } as const;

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
              className={cx("nav-group relative flex h-8 items-end px-3 pb-1.5 font-mono text-[0.64rem] tracking-[0.16em] text-ash/70 uppercase", gi > 0 && "mt-2")}
            >
              <span className="sb-label">{copy.nav.groups[g]}</span>
              <span className="nav-group-rule absolute inset-x-3 bottom-3 h-px bg-seam" aria-hidden />
            </p>
          )}
          <ul className="flex flex-col gap-0.5">
            {list.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              const label = item.soon ? copy.nav.soonLabel(item.label) : item.label;
              return (
                <li key={item.key}>
                  <RailTooltip label={item.soon ? `${item.label} · ${copy.nav.soon}` : item.label} enabled={rail}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-label={rail || item.soon ? label : undefined}
                      aria-current={active ? "page" : undefined}
                      data-nav={item.key}
                      data-soon={item.soon ? "true" : undefined}
                      className={cx(
                        "group relative flex min-h-10 items-center gap-3 rounded-xl px-3 text-[0.92rem] transition-colors",
                        active
                          ? "font-semibold text-gild"
                          : item.soon
                            ? "font-medium text-ash/80 hover:bg-bone/4 hover:text-bone"
                            : "font-medium text-ash hover:bg-bone/4 hover:text-bone",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId={onNavigate ? "nav-active-overlay" : "nav-active"}
                          className="absolute inset-0 rounded-xl bg-gild/[0.07] ring-1 ring-gild/20 ring-inset"
                          transition={sidebarSpring}
                        />
                      )}
                      <span className={cx("relative grid w-6 shrink-0 place-items-center", active && "text-gild")}>
                        <Icon />
                        {item.soon && <span className="nav-soon-dot absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-lamp/80" aria-hidden />}
                      </span>
                      <span className="sb-label relative truncate">{item.label}</span>
                      {item.soon && (
                        <span
                          className="sb-label relative ml-auto rounded-full border border-seam bg-bone/[0.03] px-2 font-mono text-[0.6rem] leading-[1.15rem] tracking-[0.12em] text-ash uppercase"
                          aria-hidden
                        >
                          {copy.nav.soon}
                        </span>
                      )}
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

/** Persistent sidebar for ≥ 768 px: an icon rail on tablets, collapsible 264 ↔ 72 px on desktop. */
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
      className="sidebar sticky top-0 hidden h-dvh shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-seam bg-sable/80 backdrop-blur-xl md:flex"
      initial={false}
      animate={mounted ? { width } : undefined}
      transition={sidebarSpring}
    >
      <div className="flex h-[72px] items-center gap-2.5 px-[20px]">
        <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label={copy.shell.homeLink}>
          <Mark size={34} className="shrink-0" />
          <span className="sb-label">
            <Wordmark />
          </span>
        </Link>
      </div>
      <nav className="flex-1 px-3.5 py-2">
        <NavList items={items} rail={rail} />
      </nav>
      <div className="sb-controls mx-3.5 mb-3 flex gap-1 rounded-2xl border border-seam bg-pelt p-1.5">
        <RailTooltip label={copy.shell.sound} enabled={rail} className="min-w-0 flex-1">
          <SoundToggle compact className="justify-center px-0" />
        </RailTooltip>
        <RailTooltip label={copy.shell.replayIntro} enabled={rail} className="min-w-0 flex-1">
          <ReplayIntroButton compact className="justify-center px-0" />
        </RailTooltip>
        <XLink className="min-w-0 flex-1 justify-center px-0" compact />
        <RailTooltip label={`${collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse} · [`} enabled={rail} className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onToggle}
            data-testid="sidebar-toggle"
            title={`${collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse} · [`}
            aria-label={collapsed || !isDesktop ? copy.shell.expand : copy.shell.collapse}
            aria-keyshortcuts="["
            aria-expanded={isDesktop ? !collapsed : false}
            className="flex min-h-11 w-full items-center justify-center rounded-xl text-ash transition-colors hover:bg-bone/5 hover:text-bone"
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
            className="absolute inset-0 bg-sable/70 backdrop-blur-sm"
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
            className="sb-overlay absolute inset-y-0 left-0 flex w-[264px] flex-col border-r border-seam bg-pelt shadow-float"
            initial={{ x: -280 }}
            animate={{ x: 0 }}
            exit={{ x: -280 }}
            transition={sidebarSpring}
          >
            <div className="flex h-[72px] items-center gap-2.5 px-[20px]">
              <Mark size={34} />
              <Wordmark />
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-2">
              <NavList items={items} rail={false} onNavigate={onClose} />
            </nav>
            <div className="mx-3 mb-3 flex flex-col gap-0.5 rounded-2xl border border-seam bg-pelt p-1.5">
              <SoundToggle />
              <ReplayIntroButton onDone={onClose} />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
