"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { brand, copy, launchCopy } from "@/config";
import { isActive, navItems } from "@/lib/nav";
import { IconMore } from "../icons";
import { LinkButton } from "../ui/Button";
import { Mark, Wordmark } from "../ui/Mark";
import { cx } from "../ui/cx";
import { AddressSearch } from "./AddressSearch";
import { HonestyBadges } from "./Badges";
import { MoreSheet } from "./MoreSheet";
import { GitHubLink, SoundToggle, XLink } from "./ShellControls";

const links = [
  { href: "/launch", label: launchCopy.nav },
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
        className="sr-only z-[100] rounded-control bg-gild px-4 py-2 text-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {copy.shell.skipToContent}
      </a>
      <header className="sticky top-0 z-50 border-b border-seam bg-sable" style={{ paddingTop: "var(--safe-top)" }}>
        <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 px-5 md:h-16 md:px-8 lg:px-10">
          <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label={copy.shell.homeLink}>
            <Mark size={32} />
            <Wordmark className="hidden xs:inline" />
          </Link>
          <nav aria-label={copy.nav.primaryLabel} className="ml-6 hidden items-center gap-0.5 lg:flex">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isActive(pathname, l.href) ? "page" : undefined}
                className={cx(
                  "relative flex min-h-9 items-center rounded-control py-1.5 pr-3 pl-5 text-[0.9375rem] font-medium transition-colors duration-150",
                  isActive(pathname, l.href) ? "bg-peat text-bone" : "text-bone",
                )}
              >
                {isActive(pathname, l.href) && <span className="absolute top-1/2 left-2 size-1.5 -translate-y-1/2 bg-gild" aria-hidden />}
                <span className={cx(!isActive(pathname, l.href) && "u-draw")}>{l.label}</span>
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <AddressSearch placement="site" className="hidden w-56 lg:block xl:w-72" />
            <div className="hidden sm:block">
              <HonestyBadges />
            </div>
            {/* On the home page the Launch widget is the page's lime action, so the header's link steps back to an outline. */}
            <LinkButton href="/launch" variant={pathname === "/" ? "secondary" : "primary"} size="sm">
              {launchCopy.home.primary}
            </LinkButton>
            <button
              type="button"
              onClick={() => setMenu(true)}
              aria-label={copy.shell.menu}
              aria-haspopup="dialog"
              aria-expanded={menu}
              data-testid="site-menu"
              className="grid size-11 place-items-center rounded-control text-lichen hover:bg-peat hover:text-bone lg:hidden"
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
    <footer className="relative z-[1] mt-28 border-t border-seam bg-sable" style={{ paddingBottom: "var(--safe-bottom)" }}>
      <div className="mx-auto grid max-w-[1280px] gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] md:px-8 md:py-16 lg:px-10">
        <div>
          <div className="flex items-center gap-2.5">
            <Mark size={30} />
            <Wordmark />
          </div>
          <p className="mt-4 max-w-xs text-[0.9375rem] leading-relaxed text-lichen">{copy.shell.footerNote}</p>
          <div className="mt-5 flex max-w-[15rem] flex-col">
            <SoundToggle className="-ml-2" />
            <XLink className="-ml-2" />
            <GitHubLink className="-ml-2" />
          </div>
        </div>
        <FooterCol title={copy.nav.groups.markets} links={items.filter((i) => i.group === "launch" || i.group === "markets")} />
        <FooterCol title={copy.nav.groups.hold} links={items.filter((i) => i.group === "hold")} />
        <FooterCol title={copy.nav.groups.verify} links={items.filter((i) => i.group === "verify")} />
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
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 border-t border-seam px-5 py-5 text-[0.875rem] text-lichen md:px-8 lg:px-10">
        <span>{copy.shell.runsOn(brand.chain.name)}</span>
        <HonestyBadges />
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: { key: string; href: string; label: string; soon?: boolean }[] }) {
  return (
    <div>
      <p className="type-label mb-2 text-lichen">{title}</p>
      <ul className="flex flex-col">
        {links.map((l) => (
          <li key={l.key}>
            <Link href={l.href} className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium text-bone md:min-h-9">
              <span className="u-draw">{l.label}</span>
              {l.soon && <span className="type-label text-lichen">{copy.nav.soon}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
