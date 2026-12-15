import type { ReactNode } from "react";

export function Section({ id, eyebrow, title, children, className }: { id: string; eyebrow: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`mx-auto max-w-[1280px] px-4 py-16 md:px-8 md:py-24 ${className ?? ""}`}>
      <div className="mb-5 flex items-center gap-4">
        <p className="eyebrow inline-flex shrink-0 items-center gap-2.5">
          <span className="size-1.5 bg-gild shadow-[0_0_10px_var(--color-gild)]" aria-hidden />
          {eyebrow}
        </p>
        <span className="h-px flex-1 bg-gradient-to-r from-seam-strong to-transparent" aria-hidden />
      </div>
      <h2 id={`${id}-title`} className="max-w-3xl font-display text-[2.3rem] leading-[1] text-bone md:text-[3.6rem]">
        {title}
      </h2>
      <div className="mt-9 md:mt-14">{children}</div>
    </section>
  );
}
