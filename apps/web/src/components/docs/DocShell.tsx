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
          <Link href={base} className="type-label mb-4 block text-lichen hover:text-bone">
            {section}
          </Link>
          <ul className="flex flex-col gap-0.5">
            {entries.map((e) => (
              <li key={e.slug}>
                <Link
                  href={`${base}/${e.slug}`}
                  aria-current={e.slug === current.slug ? "page" : undefined}
                  className={cx(
                    "relative block rounded-control py-1.5 pr-3 pl-5 text-[0.92rem] transition-colors duration-150",
                    e.slug === current.slug ? "bg-peat font-semibold text-bone" : "font-medium text-lichen hover:text-bone",
                  )}
                >
                  {e.slug === current.slug && <span className="absolute top-[0.85em] left-2 size-1.5 bg-gild" aria-hidden />}
                  <span className={cx(e.slug !== current.slug && "u-draw")}>{e.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <article className="min-w-0 max-w-[46rem]">
        <nav aria-label={section} className="mb-6 text-sm text-lichen lg:hidden">
          <Link href={base} className="inline-flex min-h-11 items-center underline underline-offset-4">
            {section}
          </Link>
        </nav>
        <header className="mb-8">
          <div className="mb-4 flex flex-wrap gap-2">
            {notLive && <Badge tone="lamp">{copy.docs.notLive(current.stage)}</Badge>}
          </div>
          <h1 className="type-title text-bone">{current.title}</h1>
          <p className="type-body mt-4 text-lichen">{current.summary}</p>
        </header>
        <div className="prose-hold">{children}</div>
        <p className="mt-12 text-xs text-lichen">{copy.docs.citeNote}</p>
        <nav className="mt-8 grid gap-3 border-t border-seam pt-6 sm:grid-cols-2" aria-label={`${copy.docs.previous} / ${copy.docs.next}`}>
          {prev ? (
            <Link href={`${base}/${prev.slug}`} className="block rounded-panel border border-seam bg-moss p-5 transition-colors hover:border-rule">
              <span className="text-xs text-lichen">{copy.docs.previous}</span>
              <span className="mt-1 block font-semibold text-bone">{prev.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link href={`${base}/${next.slug}`} className="block rounded-panel border border-seam bg-moss p-5 text-right transition-colors hover:border-rule">
              <span className="text-xs text-lichen">{copy.docs.next}</span>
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
      <h1 className="type-title text-bone">{title}</h1>
      <p className="type-body mt-4 max-w-2xl text-lichen">{lead}</p>
      <ul className="mt-10 border-b border-seam md:mt-14">
        {entries.map((e) => (
          <li key={e.slug} className="border-t border-seam">
            <Link
              href={`${base}/${e.slug}`}
              className="group grid min-w-0 gap-1.5 py-5 transition-colors hover:bg-moss md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_auto] md:items-baseline md:gap-8 md:px-4"
            >
              <span className="min-w-0 type-h3 break-words text-bone underline decoration-transparent underline-offset-4 group-hover:decoration-bone">{e.title}</span>
              <span className="type-small text-lichen">{e.summary}</span>
              <span className="md:justify-self-end">{e.stage > stage && <Badge>{copy.badges.notLive}</Badge>}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
