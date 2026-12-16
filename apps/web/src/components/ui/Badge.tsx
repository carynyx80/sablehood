import type { ReactNode } from "react";
import { cx } from "./cx";

// A status tag: fully round, a 1 px border in its colour, no fill. The colour carries a data meaning.
type Tone = "neutral" | "gild" | "frost" | "rise" | "ember" | "lamp";
const tones: Record<Tone, string> = {
  neutral: "text-ash border-seam-strong",
  gild: "text-gild border-gild/50",
  frost: "text-frost border-frost/50",
  rise: "text-rise border-rise/50",
  ember: "text-ember border-ember/50",
  lamp: "text-lamp border-lamp/50",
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
        "type-label inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}
