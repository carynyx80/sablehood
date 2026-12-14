import type { ReactNode } from "react";
import { cx } from "./cx";

type Tone = "neutral" | "gild" | "frost" | "rise" | "ember" | "lamp";
const tones: Record<Tone, string> = {
  neutral: "text-ash border-seam bg-[#ffffff06]",
  gild: "text-gild border-[#e3b45f40] bg-[#e3b45f12]",
  frost: "text-frost border-[#8fd8e840] bg-[#8fd8e812]",
  rise: "text-rise border-[#5ed39a40] bg-[#5ed39a12]",
  ember: "text-ember border-[#ff5d5d40] bg-[#ff5d5d12]",
  lamp: "text-lamp border-[#f2c66d40] bg-[#f2c66d12]",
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
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}
