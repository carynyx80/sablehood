import type { ReactNode } from "react";
import { IconInfo, IconWarn } from "../icons";
import { cx } from "./cx";

// A plain panel with an icon in the tone's colour. The tone is a meaning (verified, countdown, loss), so it
// colours the icon and the border; the ground stays flat.
type Tone = "info" | "warn" | "danger" | "frost";
const tones: Record<Tone, string> = {
  info: "border-seam bg-pelt",
  frost: "border-frost/35 bg-pelt",
  warn: "border-lamp/35 bg-pelt",
  danger: "border-ember/40 bg-pelt",
};
const iconTone: Record<Tone, string> = {
  info: "text-bone",
  frost: "text-frost",
  warn: "text-lamp",
  danger: "text-ember",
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
    <div className={cx("relative flex gap-3 rounded-card border p-4 text-bone md:px-5", tones[tone], className)}>
      <span className={cx("mt-0.5 shrink-0", iconTone[tone])}>{tone === "warn" || tone === "danger" ? <IconWarn /> : <IconInfo />}</span>
      <div className="min-w-0 text-[0.975rem] leading-relaxed">
        {title && <p className="font-semibold text-bone">{title}</p>}
        {children && <div className={cx("text-ash", title ? "mt-1" : undefined)}>{children}</div>}
      </div>
    </div>
  );
}
