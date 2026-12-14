"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { brand, copy } from "@/config";
import { isActive, navItems } from "@/lib/nav";
import { IconMore } from "../icons";
import { LinkButton } from "../ui/Button";
import { Mark, Wordmark } from "../ui/Mark";
import { cx } from "../ui/cx";
import { HonestyBadges } from "./Badges";
import { MoreSheet } from "./MoreSheet";
import { ReplayIntroButton, SoundToggle, XLink } from "./ShellControls";

const links = [
  { href: "/docs", label: copy.nav.docs },
  { href: "/guides", label: copy.nav.guides },
  { href: "/answers", label: copy.nav.answers },
  { href: "/scan", label: copy.nav.scan },
  { href: "/status", label: copy.nav.status },
];

/** Marketing and docs chrome: full-bleed with a top bar. */
const items = navItems();

export function SiteHeader() {
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [pathname]);
  return (
    <>
      <a
        href="#main"
        className="sr-only z-[100] rounded-lg bg-gild px-4 py-2 text-sable focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {copy.shell.skipToContent}
      </a>
      <header className="sticky top-0 z-50 border-b border-seam bg-sable/75 backdrop-blur-md" style={{ paddingTop: "var(--safe-top)" }}>
        <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-3 px-4 md:px-8">
          <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label={copy.shell.homeLink}>
            <Mark size={32} />
            <Wordmark className="hidden xs:inline" />
          </Link>
          <nav aria-label={copy.nav.primaryLabel} className="ml-6 hidden items-center gap-1 lg:flex">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isActive(pathname, l.href) ? "page" : undefined}
                className={cx(
                  "rounded-lg px-3 py-2 text-[0.92rem] transition-colors",
                  isActive(pathname, l.href) ? "text-bone" : "text-ash hover:text-bone",
                )}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden sm:block">
              <HonestyBadges />
            </div>
            <LinkButton href="/vault" variant="primary" size="sm">
              {copy.nav.openApp}
            </LinkButton>
            <button
              type="button"
              onClick={() => setMenu(true)}
              aria-label={copy.shell.menu}
              aria-haspopup="dialog"
              aria-expanded={menu}
              data-testid="site-menu"
              className="grid size-11 place-items-center rounded-xl text-ash hover:bg-[#ffffff0a] hover:text-bone lg:hidden"
            >
              <IconMore />
            </button>
          </div>
        </div>
      </header>
      <MoreSheet items={items} open={menu} onClose={() => setMenu(false)} />
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative z-[1] mt-24 border-t border-seam" style={{ paddingBottom: "var(--safe-bottom)" }}>
      <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-12 md:grid-cols-[1.4fr_1fr_1fr_1fr] md:px-8">
        <div>
          <div className="flex items-center gap-2.5">
            <Mark size={30} />
            <Wordmark />
          </div>
          <p className="mt-4 max-w-xs text-sm text-ash">{copy.shell.footerNote}</p>
          <div className="mt-4 -ml-3 flex max-w-xs flex-col">
            <SoundToggle />
            <ReplayIntroButton />
            <XLink />
          </div>
        </div>
        <FooterCol title={copy.nav.groups.hold} links={items.filter((i) => ["vault", "spot", "portfolio", "trade", "pool", "bridge", "stake"].includes(i.key))} />
        <FooterCol title={copy.nav.groups.verify} links={items.filter((i) => ["scan", "proof", "contracts", "status", "reserves"].includes(i.key))} />
        <FooterCol
          title={copy.nav.groups.learn}
          links={[
            { key: "docs", href: "/docs", label: copy.nav.docs },
            { key: "guides", href: "/guides", label: copy.nav.guides },
            { key: "answers", href: "/answers", label: copy.nav.answers },
            { key: "legal", href: "/legal", label: copy.nav.legal },
          ]}
        />
      </div>
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 border-t border-seam px-4 py-5 text-xs text-ash md:px-8">
        <span>{brand.name}</span>
        <HonestyBadges />
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: { key: string; href: string; label: string }[] }) {
  return (
    <div>
      <p className="eyebrow mb-3 text-ash!">{title}</p>
      <ul className="flex flex-col">
        {links.map((l) => (
          <li key={l.key}>
            <Link href={l.href} className="inline-flex min-h-11 items-center text-[0.95rem] text-bone/90 hover:text-gild md:min-h-9">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
