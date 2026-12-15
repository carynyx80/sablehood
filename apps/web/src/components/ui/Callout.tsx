import type { ReactNode } from "react";
import { IconInfo, IconWarn } from "../icons";
import { cx } from "./cx";

type Tone = "info" | "warn" | "danger" | "frost";
const tones: Record<Tone, string> = {
  info: "border-seam bg-pelt text-bone shadow-soft",
  frost: "border-frost/20 bg-sky",
  warn: "border-lamp/25 bg-butter",
  danger: "border-ember/25 bg-peach",
};
const iconTone: Record<Tone, string> = {
  info: "text-gild bg-gild/10",
  frost: "text-frost bg-frost/10",
  warn: "text-lamp bg-lamp/10",
  danger: "text-ember bg-ember/10",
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
    <div className={cx("relative flex gap-3.5 overflow-hidden rounded-[16px] border p-4 md:p-5", tones[tone], className)}>
      <span className={cx("grid size-8 shrink-0 place-items-center rounded-[10px]", iconTone[tone])}>
        {tone === "warn" || tone === "danger" ? <IconWarn /> : <IconInfo />}
      </span>
      <div className="min-w-0 self-center text-[0.95rem] leading-relaxed">
        {title && <p className="font-semibold text-bone">{title}</p>}
        {children && <div className={cx("text-ash", title ? "mt-1" : undefined)}>{children}</div>}
      </div>
    </div>
  );
}
