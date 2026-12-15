import Link from "next/link";
import type { ReactNode } from "react";
import { copy, type DocEntry } from "@/config";
import { Badge } from "../ui/Badge";
import { cx } from "../ui/cx";

/** Docs and guides layout: section list on the left (desktop), article, previous/next. */
export function DocShell({
  base,
  section,
  entries,
  current,
  notLive,
  children,
}: {
  base: "/docs" | "/guides";
  section: string;
  entries: DocEntry[];
  current: DocEntry;
  notLive: boolean;
  children: ReactNode;
}) {
  const i = entries.findIndex((e) => e.slug === current.slug);
  const prev = i > 0 ? entries[i - 1] : undefined;
  const next = i >= 0 && i < entries.length - 1 ? entries[i + 1] : undefined;
  return (
    <div className="mx-auto grid max-w-[1280px] gap-10 px-4 pt-10 pb-8 md:px-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:pt-16">
      <aside className="hidden lg:block">
        <nav aria-label={section} className="sticky top-24">
          <Link href={base} className="eyebrow mb-4 block">
            {section}
          </Link>
          <ul className="flex flex-col gap-0.5">
            {entries.map((e) => (
              <li key={e.slug}>
                <Link
                  href={`${base}/${e.slug}`}
                  aria-current={e.slug === current.slug ? "page" : undefined}
                  className={cx(
                    "block rounded-xl px-3 py-1.5 text-[0.92rem] transition-colors",
                    e.slug === current.slug ? "bg-gild/8 font-semibold text-gild" : "font-medium text-ash hover:bg-bone/4 hover:text-bone",
                  )}
                >
                  {e.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <article className="min-w-0 max-w-[46rem]">
        <nav aria-label={section} className="mb-6 text-sm text-ash lg:hidden">
          <Link href={base} className="inline-flex min-h-11 items-center underline underline-offset-4">
            {section}
          </Link>
        </nav>
        <header className="mb-8">
          <div className="mb-4 flex flex-wrap gap-2">
            {notLive && <Badge tone="lamp">{copy.docs.notLive(current.stage)}</Badge>}
          </div>
          <h1 className="font-display text-[2.6rem] leading-[1.05] text-bone md:text-[3.4rem]">{current.title}</h1>
          <p className="mt-3 text-lg text-ash">{current.summary}</p>
        </header>
        <div className="prose-hold">{children}</div>
        <p className="mt-12 text-xs text-ash">{copy.docs.citeNote}</p>
        <nav className="mt-8 grid gap-3 border-t border-seam pt-6 sm:grid-cols-2" aria-label={`${copy.docs.previous} / ${copy.docs.next}`}>
          {prev ? (
            <Link href={`${base}/${prev.slug}`} className="card block p-5">
              <span className="text-xs text-ash">{copy.docs.previous}</span>
              <span className="mt-1 block font-semibold text-bone">{prev.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link href={`${base}/${next.slug}`} className="card block p-5 text-right">
              <span className="text-xs text-ash">{copy.docs.next}</span>
              <span className="mt-1 block font-semibold text-bone">{next.title}</span>
            </Link>
          )}
        </nav>
      </article>
    </div>
  );
}

export function DocIndex({ base, title, lead, entries, stage }: { base: string; title: string; lead: string; entries: DocEntry[]; stage: number }) {
  return (
    <div className="mx-auto max-w-[1280px] px-4 pt-10 pb-8 md:px-8 md:pt-16">
      <h1 className="font-display text-[2.8rem] leading-[1.04] text-bone md:text-[3.8rem]">{title}</h1>
      <p className="mt-3 max-w-2xl text-lg text-ash">{lead}</p>
      <ul className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => (
          <li key={e.slug}>
            <Link href={`${base}/${e.slug}`} className="card group flex h-full min-w-0 flex-col p-5 hover:border-gild/25 md:p-6">
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 font-display text-2xl break-words text-bone group-hover:text-gild">{e.title}</span>
                {e.stage > stage && <Badge>{copy.badges.notLive}</Badge>}
              </span>
              <span className="mt-2 text-sm text-ash">{e.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
