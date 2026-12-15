import type { ReactNode } from "react";
import { cx } from "./cx";

type Tone = "neutral" | "gild" | "frost" | "rise" | "ember" | "lamp";
const tones: Record<Tone, string> = {
  neutral: "text-ash border-seam bg-pelt",
  gild: "text-gild border-gild/15 bg-gild/8",
  frost: "text-frost border-frost/15 bg-frost/8",
  rise: "text-rise border-rise/15 bg-rise/8",
  ember: "text-ember border-ember/15 bg-ember/8",
  lamp: "text-lamp border-lamp/15 bg-lamp/8",
};

export function Badge({
  tone = "neutral",
  children,
  className,
  title,
  dot,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
  dot?: boolean;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}
