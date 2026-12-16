import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Operate panel (DESIGN.md section 5): moss ground, 1 px seam edge, 4 px corners, 24 px padding, an h3 title with
 * its provenance stub under it. Panels vary in width by content; a panel never holds a panel.
 */
export function Panel({
  title,
  stub,
  aside,
  children,
  className,
  testId,
  id,
}: {
  title?: ReactNode;
  /** Where the figures come from: a contract and its address, or a block range. Rendered in machine type. */
  stub?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
  testId?: string;
  id?: string;
}) {
  const titleId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={title ? titleId : undefined} data-testid={testId} className={cx("card p-5 md:p-6", className)}>
      {(title || aside) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            {title && (
              <h3 id={titleId} className="type-h3 text-bone">
                {title}
              </h3>
            )}
            {stub && <div className="type-machine mt-1 text-lichen">{stub}</div>}
          </div>
          {aside && <div className="shrink-0">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Register rows: label left in Franklin, figure right on one digit grid, a seam rule between rows. */
export function Register({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx("divide-y divide-seam", className)}>{children}</dl>;
}

export function RegisterRow({ label, children, testId }: { label: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <div className="flex min-h-10 items-baseline justify-between gap-4 py-2.5" data-testid={testId}>
      <dt className="type-label text-lichen">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
