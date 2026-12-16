import type { ReactNode } from "react";

/**
 * Operate page header (DESIGN.md section 5): title (40 px, 30 on phones), one plain lead of at most 60ch, then the
 * provenance stub (contract and address, or a block range) in machine type. Short, so work starts above the fold.
 * `eyebrow` is kept for existing callers and renders as a quiet line under the lead, never above the title.
 */
export function PageHeader({
  eyebrow,
  title,
  lead,
  stub,
  aside,
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  stub?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-5 md:mb-10 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0 max-w-3xl">
        <h1 className="type-title text-bone">{title}</h1>
        {lead && <p className="type-body mt-3 max-w-[60ch] text-lichen">{lead}</p>}
        {eyebrow && <p className="type-small mt-2 text-lichen">{eyebrow}</p>}
        {stub && <div className="type-machine mt-3 text-lichen">{stub}</div>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </header>
  );
}
