import type { ReactNode } from "react";
import { copy } from "@/config";
import { formatBtc, formatInteger } from "@/lib/format";
import { cx } from "./cx";

/**
 * The register figure (DESIGN.md section 5, the Operate signature): an integer of sats in Martian Mono, right-aligned
 * on the panel's digit grid, the unit "sats" in lichen after it, and the BTC value (8 dp) beneath in 12 px lichen.
 * `null` renders a dash in the same cell, so a column keeps its shape while a read is pending.
 */
export function SatsFigure({
  sats,
  size = "md",
  btc = true,
  className,
  testId,
}: {
  sats: bigint | null;
  size?: "md" | "lg";
  btc?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <span className={cx("inline-flex flex-col items-end", className)} data-testid={testId}>
      <span className="whitespace-nowrap">
        <span className={cx(size === "lg" ? "type-figure-lg" : "type-figure", "text-bone")}>{sats === null ? "–" : formatInteger(sats)}</span>
        {sats !== null && <span className="type-small ml-1.5 text-lichen">{copy.components.sats(sats)}</span>}
      </span>
      {btc && sats !== null && (
        <span className="mt-0.5 font-mono text-[0.75rem] leading-4 text-lichen [font-stretch:100%]">
          {formatBtc(sats, { unit: false })} {copy.components.btc}
        </span>
      )}
    </span>
  );
}

/** Any other figure (price, block, count, percentage) in the register's mono, tabular, at the figure size. */
export function Figure({ children, size = "md", className, testId }: { children: ReactNode; size?: "md" | "lg"; className?: string; testId?: string }) {
  return (
    <span className={cx(size === "lg" ? "type-figure-lg" : "type-figure", "whitespace-nowrap", className)} data-testid={testId}>
      {children}
    </span>
  );
}
