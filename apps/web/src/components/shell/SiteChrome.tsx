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
import { HonestyBadges } from "./Badges";
import { MoreSheet } from "./MoreSheet";
import { ReplayIntroButton, SoundToggle, XLink } from "./ShellControls";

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
        className="sr-only z-[100] rounded-lg bg-gild px-4 py-2 text-on-accent focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {copy.shell.skipToContent}
      </a>
      <header className="sticky top-0 z-50 border-b border-seam bg-sable/75 backdrop-blur-xl" style={{ paddingTop: "var(--safe-top)" }}>
        <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-3 px-4 md:h-[72px] md:px-8">
          <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label={copy.shell.homeLink}>
            <Mark size={32} />
            <Wordmark className="hidden xs:inline" />
          </Link>
          <nav aria-label={copy.nav.primaryLabel} className="ml-6 hidden items-center gap-0.5 rounded-full border border-seam bg-pelt/80 p-1 lg:flex">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isActive(pathname, l.href) ? "page" : undefined}
                className={cx(
                  "rounded-full px-3.5 py-1.5 text-[0.9rem] font-medium transition-colors",
                  isActive(pathname, l.href) ? "bg-gild/10 text-gild ring-1 ring-gild/25 ring-inset" : "text-ash hover:bg-bone/5 hover:text-bone",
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
            <LinkButton href="/launch" variant="primary" size="sm">
              {launchCopy.home.primary}
            </LinkButton>
            <button
              type="button"
              onClick={() => setMenu(true)}
              aria-label={copy.shell.menu}
              aria-haspopup="dialog"
              aria-expanded={menu}
              data-testid="site-menu"
              className="grid size-11 place-items-center rounded-xl text-ash hover:bg-bone/4 hover:text-bone lg:hidden"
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
    <footer className="relative z-[1] mt-28 overflow-hidden border-t border-seam bg-sable" style={{ paddingBottom: "var(--safe-bottom)" }}>
      <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] md:px-8 md:py-16">
        <div>
          <div className="flex items-center gap-2.5">
            <Mark size={30} />
            <Wordmark />
          </div>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-ash">{copy.shell.footerNote}</p>
          <div className="mt-5 flex max-w-[15rem] flex-col gap-0.5 rounded-2xl border border-seam bg-pelt p-1.5">
            <SoundToggle />
            <ReplayIntroButton />
            <XLink />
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
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 border-t border-seam px-4 py-5 font-mono text-[0.72rem] tracking-[0.08em] text-ash uppercase md:px-8">
        <span className="inline-flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-gild shadow-[0_0_8px_var(--color-gild)]" aria-hidden />
          {brand.name} · {brand.chain.name}
        </span>
        <HonestyBadges />
      </div>
      <p
        aria-hidden
        className="pointer-events-none mx-auto -mb-[0.2em] max-w-[1280px] px-4 font-display text-[clamp(4rem,17vw,15rem)] leading-[0.8] font-semibold tracking-[-0.06em] text-transparent select-none md:px-8"
        style={{ WebkitTextStroke: "1px var(--color-seam-strong)", backgroundImage: "linear-gradient(180deg, color-mix(in oklab, var(--color-gild) 14%, transparent), transparent 75%)", WebkitBackgroundClip: "text", backgroundClip: "text" }}
      >
        {brand.name}
      </p>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: { key: string; href: string; label: string; soon?: boolean }[] }) {
  return (
    <div>
      <p className="mb-3 font-mono text-[0.68rem] tracking-[0.16em] text-ash uppercase">{title}</p>
      <ul className="flex flex-col">
        {links.map((l) => (
          <li key={l.key}>
            <Link href={l.href} className="inline-flex min-h-11 items-center gap-2 text-[0.95rem] font-medium text-bone transition-colors hover:text-gild md:min-h-9">
              {l.label}
              {l.soon && (
                <span className="rounded-full border border-seam px-1.5 font-mono text-[0.58rem] leading-4 tracking-[0.12em] text-ash uppercase">{copy.nav.soon}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
