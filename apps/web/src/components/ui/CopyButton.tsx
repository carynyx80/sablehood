"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { copy } from "@/config";
import { IconCheck, IconCopy } from "../icons";
import { cx } from "./cx";

/** Copy → check morph. */
export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        } catch {
          setDone(false);
        }
      }}
      className={cx(
        "relative inline-grid size-11 place-items-center rounded-control text-lichen transition-colors hover:bg-peat hover:text-bone sm:size-8",
        className,
      )}
      aria-label={done ? copy.components.copied : (label ?? copy.components.copy)}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={done ? "check" : "copy"}
          initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={{ opacity: 0, scale: 0.6, rotate: 20 }}
          transition={{ type: "spring", stiffness: 600, damping: 30 }}
          className={done ? "text-rise" : undefined}
        >
          {done ? <IconCheck width={16} height={16} /> : <IconCopy width={16} height={16} />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
