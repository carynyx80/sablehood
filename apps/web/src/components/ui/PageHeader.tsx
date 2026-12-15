import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, lead, aside }: { eyebrow?: string; title: string; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-5 md:mb-12 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        {eyebrow && (
          <p className="eyebrow mb-4 inline-flex items-center gap-2 rounded-full bg-gild/8 px-3 py-1">
            <span className="size-1.5 rounded-full bg-gild" aria-hidden />
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-[2.35rem] leading-[1.06] text-bone md:text-[3.25rem]">{title}</h1>
        {lead && <p className="mt-4 max-w-xl text-[1.04rem] leading-relaxed text-ash">{lead}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </header>
  );
}
