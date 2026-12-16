import type { ReactNode } from "react";

/**
 * App page title: left-aligned display type, then one plain lead. The optional `eyebrow` is context (network,
 * protocol), so it reads as a quiet line under the lead rather than a label above the title.
 */
export function PageHeader({ eyebrow, title, lead, aside }: { eyebrow?: string; title: string; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-5 md:mb-12 md:flex-row md:items-end md:justify-between">
      <div className="max-w-3xl">
        <h1 className="type-display text-[3.25rem] text-bone md:text-[5rem]">{title}</h1>
        {lead && <p className="mt-5 max-w-[60ch] text-[1.0625rem] leading-relaxed text-ash">{lead}</p>}
        {eyebrow && <p className="type-label mt-3 text-ash">{eyebrow}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </header>
  );
}
