import type { ReactNode } from "react";
import { cx } from "./cx";

// A note in the page body: a small square mark in the tone's colour, a title in bone and the body in lichen.
// No box, no border, no warning triangle (DESIGN.md: read state lives in the top bar, alerts are not boxes). The
// words carry the meaning; the mark's colour repeats it. Chain read state does not use this: see StatusLine and the
// top bar's ReadStateBar.
type Tone = "info" | "warn" | "danger" | "frost";
const mark: Record<Tone, string> = {
  info: "bg-lichen",
  frost: "bg-frost",
  warn: "bg-lamp",
  danger: "bg-ember",
};

export function Callout({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex gap-3 text-bone", className)} data-tone={tone}>
      <span aria-hidden className={cx("mt-[0.5em] size-1.5 shrink-0", mark[tone])} />
      <div className="min-w-0 text-[0.9375rem] leading-relaxed">
        {title && <p className="font-semibold text-bone">{title}</p>}
        {children && <div className={cx(title ? "mt-0.5 text-lichen" : "text-bone")}>{children}</div>}
      </div>
    </div>
  );
}
