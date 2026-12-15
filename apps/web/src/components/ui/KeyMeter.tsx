"use client";

import { motion } from "motion/react";
import { useMemo } from "react";
import { copy } from "@/config";
import { cx } from "./cx";

export const KEY_COUNT = 1024;

/** Used-leaf set from the vault's 4 × uint256 bitmap (usedBitmap(root, 0..3)). Bit i of word w = leaf w·256+i. */
export function leavesFromBitmap(words: readonly bigint[]): Set<number> {
  const s = new Set<number>();
  words.forEach((w, wi) => {
    for (let i = 0; i < 256; i++) if ((w >> BigInt(i)) & 1n) s.add(wi * 256 + i);
  });
  return s;
}

/**
 * 1,024 one-time keys as a 32 × 32 grid. Burned keys are ember; the most recent burn "stitches" in.
 * Accessible as a single meter with a text summary.
 */
export function KeyMeter({
  used,
  recent,
  total = KEY_COUNT,
  className,
  label,
}: {
  used: ReadonlySet<number>;
  recent?: number | null;
  total?: number;
  className?: string;
  label?: string;
}) {
  const cols = Math.ceil(Math.sqrt(total));
  const cell = 10;
  const gap = 2;
  const size = cols * (cell + gap) - gap;
  const paths = useMemo(() => {
    let burned = "";
    let free = "";
    for (let i = 0; i < total; i++) {
      if (i === recent) continue;
      const x = (i % cols) * (cell + gap);
      const y = Math.floor(i / cols) * (cell + gap);
      const d = `M${x} ${y}h${cell}v${cell}h-${cell}z`;
      if (used.has(i)) burned += d;
      else free += d;
    }
    return { burned, free };
  }, [used, recent, total, cols]);
  const count = used.size;
  const summary = label ?? copy.components.keyMeter(count, total);
  return (
    <figure className={cx("w-full", className)}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={count}
        aria-label={summary}
        className="block h-auto w-full"
      >
        <path d={paths.free} fill="var(--color-gild)" opacity="0.16" />
        <path d={paths.burned} fill="var(--color-ember)" opacity="0.9" />
        {recent != null && recent >= 0 && recent < total && (
          <motion.rect
            key={recent}
            x={(recent % cols) * (cell + gap)}
            y={Math.floor(recent / cols) * (cell + gap)}
            width={cell}
            height={cell}
            initial={{ fill: "var(--color-gild)", scale: 1.8, opacity: 0 }}
            animate={{ fill: used.has(recent) ? "var(--color-ember)" : "var(--color-gild)", scale: 1, opacity: used.has(recent) ? 1 : 0.16 }}
            transition={{ type: "spring", stiffness: 300, damping: 18 }}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        )}
      </svg>
      <figcaption className="mt-2 flex justify-between font-mono text-[0.7rem] text-ash tnum">
        <span>{summary}</span>
        <span>{copy.components.keyMeterRemaining(total - count)}</span>
      </figcaption>
    </figure>
  );
}
