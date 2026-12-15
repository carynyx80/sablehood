import type { ReactNode } from "react";
import { cx } from "./cx";

type Tone = "neutral" | "gild" | "frost" | "rise" | "ember" | "lamp";
const tones: Record<Tone, string> = {
  neutral: "text-ash border-seam bg-bone/[0.03]",
  gild: "text-gild border-gild/25 bg-gild/10",
  frost: "text-frost border-frost/25 bg-frost/10",
  rise: "text-rise border-rise/25 bg-rise/10",
  ember: "text-ember border-ember/25 bg-ember/10",
  lamp: "text-lamp border-lamp/25 bg-lamp/10",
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
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.74rem] font-semibold leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current shadow-[0_0_8px_currentColor]" aria-hidden />}
      {children}
    </span>
  );
}
