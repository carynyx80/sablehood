import type { ReactNode } from "react";

export function Section({ id, eyebrow, title, children, className }: { id: string; eyebrow: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`mx-auto max-w-[1280px] px-4 py-16 md:px-8 md:py-24 ${className ?? ""}`}>
      <p className="eyebrow mb-4">{eyebrow}</p>
      <h2 id={`${id}-title`} className="max-w-3xl font-display text-[2.1rem] leading-[1.08] text-bone md:text-[3rem]">
        {title}
      </h2>
      <div className="mt-8 md:mt-12">{children}</div>
    </section>
  );
}
