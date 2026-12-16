"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { copy } from "@/config";
import { usePersistedState } from "@/hooks/useLocalStorage";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { navItems, tabItems } from "@/lib/nav";
import { Mark } from "../ui/Mark";
import { AddressSearch } from "./AddressSearch";
import { HonestyBadges } from "./Badges";
import { MobileTabBar } from "./MobileTabBar";
import { MoreSheet } from "./MoreSheet";
import { ReadStateBar } from "./ReadStateBar";
import { ShellStateProvider } from "./ShellState";
import { SIDEBAR_KEY, Sidebar, SidebarOverlay } from "./Sidebar";
import { WalletButton } from "./WalletButton";

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** App shell (13.4): sidebar ≥ 768 px, top bar, bottom tab bar + More sheet < 768 px. */
const items = navItems();
const tabs = tabItems();

export function AppShell({ children }: { children: ReactNode }) {
  const [state, setState] = usePersistedState<"expanded" | "collapsed">(SIDEBAR_KEY, "expanded");
  const isDesktop = useMediaQuery("(min-width: 1024px)", true);
  const isTablet = useMediaQuery("(min-width: 768px) and (max-width: 1023.98px)");
  const [mounted, setMounted] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [more, setMore] = useState(false);
  const pathname = usePathname();
  const collapsed = state === "collapsed";

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    document.documentElement.dataset.sidebar = state;
  }, [state]);
  useEffect(() => {
    setOverlay(false);
    setMore(false);
  }, [pathname]);
  useEffect(() => {
    if (!isTablet) setOverlay(false);
  }, [isTablet]);

  const toggle = useCallback(() => {
    if (isDesktop) setState(collapsed ? "expanded" : "collapsed");
    else if (isTablet) setOverlay((o) => !o);
  }, [isDesktop, isTablet, collapsed, setState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return (
    <ShellStateProvider>
      <div className="relative z-[1] flex min-h-dvh">
        <a
          href="#main"
          className="sr-only z-[100] rounded-control bg-gild px-4 py-2 text-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          {copy.shell.skipToContent}
        </a>
        <Sidebar items={items} collapsed={collapsed} isDesktop={isDesktop} mounted={mounted} onToggle={toggle} />
        <SidebarOverlay items={items} open={overlay} onClose={() => setOverlay(false)} />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top bar, 56 px: the read state as one line of text (a strip under the bar on phones), badges, wallet. */}
          <header className="sticky top-0 z-50 bg-sable" style={{ paddingTop: "var(--safe-top)" }}>
            <div className="border-b border-seam">
              <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 px-5 md:px-8 lg:px-10">
                <Link href="/" className="flex min-h-11 items-center md:hidden" aria-label={copy.shell.homeLink}>
                  <Mark size={30} />
                </Link>
                <ReadStateBar className="hidden md:flex" />
                <HonestyBadges className="min-w-0 md:ml-2" />
                <div className="ml-auto flex items-center gap-2">
                  <AddressSearch placement="app" className="hidden w-64 lg:block xl:w-72" />
                  <WalletButton placement="bar" />
                </div>
              </div>
            </div>
            <div className="md:hidden">
              <ReadStateBar strip />
            </div>
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1280px] flex-1 px-5 pt-8 pb-[calc(var(--tabbar-h)+var(--safe-bottom)+40px)] outline-none md:px-8 md:pt-10 md:pb-24 lg:px-10"
          >
            {children}
          </main>
        </div>
        <MobileTabBar tabs={tabs} onMore={() => setMore(true)} moreOpen={more} />
        <MoreSheet items={items} open={more} onClose={() => setMore(false)} />
      </div>
    </ShellStateProvider>
  );
}
