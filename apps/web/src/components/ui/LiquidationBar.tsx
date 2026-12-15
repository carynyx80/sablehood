"use client";

import { motion } from "motion/react";
import { copy } from "@/config";
import { formatBps } from "@/lib/format";
import { cx } from "./cx";

/**
 * Distance from the mark price to the liquidation price, in bps of the mark. The bar shrinks toward the
 * left as the position nears liquidation and breathes amber inside `warnBps`.
 */
export function LiquidationBar({
  distanceBps,
  warnBps = 1000,
  scaleBps = 5000,
}: {
  distanceBps: number;
  warnBps?: number;
  scaleBps?: number;
}) {
  const d = Math.max(0, distanceBps);
  const pct = Math.min(1, d / scaleBps);
  const near = d <= warnBps;
  const critical = d <= warnBps / 4;
  return (
    <div className="w-full">
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={scaleBps}
        aria-valuenow={Math.round(d)}
        aria-valuetext={copy.components.liqDistance(formatBps(d))}
        aria-label={copy.components.liqDistance(formatBps(d))}
        className="relative h-2 overflow-hidden rounded-full bg-stone ring-1 ring-seam ring-inset"
      >
        <motion.span
          className={cx("absolute inset-y-0 left-0 rounded-full", critical ? "bg-ember shadow-[0_0_12px_var(--color-ember)]" : near ? "bg-lamp shadow-[0_0_12px_var(--color-lamp)]" : "bg-rise shadow-[0_0_12px_-2px_var(--color-rise)]")}
          initial={false}
          animate={{ width: `${pct * 100}%`, opacity: near ? [1, 0.55, 1] : 1 }}
          transition={{
            width: { type: "spring", stiffness: 180, damping: 26 },
            opacity: near ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 },
          }}
        />
      </div>
      <p className={cx("mt-1.5 font-mono text-[0.72rem] tnum", near ? "text-lamp" : "text-ash")}>
        {copy.components.liqDistance(formatBps(d))}
        {near && <span className="ml-2">· {copy.components.liqNear}</span>}
      </p>
    </div>
  );
}
