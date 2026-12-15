import type { ReactNode } from "react";

export function Section({ id, eyebrow, title, children, className }: { id: string; eyebrow: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`mx-auto max-w-[1280px] px-4 py-16 md:px-8 md:py-24 ${className ?? ""}`}>
      <p className="eyebrow mb-4 inline-flex items-center gap-2 rounded-full bg-gild/8 px-3 py-1">
        <span className="size-1.5 rounded-full bg-gild" aria-hidden />
        {eyebrow}
      </p>
      <h2 id={`${id}-title`} className="max-w-3xl font-display text-[2.15rem] leading-[1.08] text-bone md:text-[3.2rem]">
        {title}
      </h2>
      <div className="mt-9 md:mt-14">{children}</div>
    </section>
  );
}
