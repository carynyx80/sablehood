import type { ReactNode } from "react";
import { cx } from "./cx";

// A status tag: a square-cornered peat chip with the words in the state's colour, and an optional round dot.
// The words carry the meaning; colour only repeats it. No pill, no tinted outline.
type Tone = "neutral" | "gild" | "frost" | "rise" | "ember" | "lamp";
const tones: Record<Tone, { text: string; dot: string }> = {
  neutral: { text: "text-bone", dot: "bg-lichen" },
  gild: { text: "text-gild", dot: "bg-gild" },
  frost: { text: "text-frost", dot: "bg-frost" },
  rise: { text: "text-rise", dot: "bg-rise" },
  ember: { text: "text-ember", dot: "bg-ember" },
  lamp: { text: "text-lamp", dot: "bg-lamp" },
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
        "type-label inline-flex h-6 items-center gap-1.5 rounded-control bg-peat px-2 whitespace-nowrap",
        tones[tone].text,
        className,
      )}
    >
      {dot && <span className={cx("size-1.5 shrink-0 rounded-full", tones[tone].dot)} aria-hidden />}
      {children}
    </span>
  );
}
