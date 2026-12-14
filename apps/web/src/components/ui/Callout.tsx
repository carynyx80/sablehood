import type { ReactNode } from "react";
import { IconInfo, IconWarn } from "../icons";
import { cx } from "./cx";

type Tone = "info" | "warn" | "danger" | "frost";
const tones: Record<Tone, string> = {
  info: "border-seam bg-pelt text-bone",
  frost: "border-[#8fd8e833] bg-[#8fd8e80a]",
  warn: "border-[#f2c66d40] bg-[#f2c66d0d]",
  danger: "border-[#ff5d5d40] bg-[#ff5d5d0d]",
};
const iconTone: Record<Tone, string> = { info: "text-ash", frost: "text-frost", warn: "text-lamp", danger: "text-ember" };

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
    <div className={cx("flex gap-3 rounded-2xl border p-4", tones[tone], className)}>
      <span className={cx("mt-0.5 shrink-0", iconTone[tone])}>
        {tone === "warn" || tone === "danger" ? <IconWarn /> : <IconInfo />}
      </span>
      <div className="min-w-0 text-[0.95rem] leading-relaxed">
        {title && <p className="font-medium text-bone">{title}</p>}
        {children && <div className={cx("text-ash", title ? "mt-1" : undefined)}>{children}</div>}
      </div>
    </div>
  );
}
