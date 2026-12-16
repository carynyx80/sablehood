import type { ReactNode } from "react";

/** A home or info section: a rule, a left-aligned heading, then the content. `eyebrow` is optional context under it. */
export function Section({ id, eyebrow, title, children, className }: { id: string; eyebrow?: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`mx-auto max-w-[1280px] px-4 py-16 md:px-8 md:py-24 ${className ?? ""}`}>
      <div className="border-t border-seam pt-6 md:pt-8">
        <h2 id={`${id}-title`} className="max-w-3xl font-display text-[2.25rem] leading-[0.95] text-bone md:text-[3.5rem]">
          {title}
        </h2>
        {eyebrow && <p className="type-label mt-3 text-lichen">{eyebrow}</p>}
      </div>
      <div className="mt-8 md:mt-12">{children}</div>
    </section>
  );
}
