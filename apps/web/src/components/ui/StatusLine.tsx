import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

// A state as one line of text: a round dot in the state's colour, then the words. The words carry the meaning;
// the colour only repeats it. Size and colour of the words come from the caller. Used for chain read state, network state and other "what is true now" lines in
// place of bordered alert boxes.
export type StatusTone = "rise" | "lamp" | "ember" | "frost" | "gild" | "neutral";

const dot: Record<StatusTone, string> = {
  rise: "bg-rise",
  lamp: "bg-lamp",
  ember: "bg-ember",
  frost: "bg-frost",
  gild: "bg-gild",
  neutral: "bg-lichen",
};

export function StatusDot({ tone, className }: { tone: StatusTone; className?: string }) {
  return <span aria-hidden className={cx("inline-block size-2 shrink-0 rounded-full", dot[tone], className)} />;
}

export function StatusLine({
  tone,
  children,
  className,
  as: Tag = "p",
  ...rest
}: { tone: StatusTone; children: ReactNode; as?: "p" | "div" | "span" } & HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={cx("flex min-w-0 items-start gap-2.5 leading-snug", className)} {...rest}>
      <StatusDot tone={tone} className="mt-[0.4em]" />
      <span className="min-w-0">{children}</span>
    </Tag>
  );
}
