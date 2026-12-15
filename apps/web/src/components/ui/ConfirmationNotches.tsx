"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { copy } from "@/config";
import { useSound } from "../providers/SoundProvider";

/** Bitcoin confirmations as six lime notches. Plays one soft bell per new confirmation when sound is on. */
export function ConfirmationNotches({ count, of = 6, sound = true }: { count: number; of?: number; sound?: boolean }) {
  const n = Math.max(0, Math.min(of, Math.floor(count)));
  const bell = useSound("confirm");
  const prev = useRef(n);
  useEffect(() => {
    if (sound && n > prev.current) for (let i = prev.current + 1; i <= n; i++) bell({ index: i });
    prev.current = n;
  }, [n, sound, bell]);
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={of}
      aria-valuenow={n}
      aria-label={copy.components.notches(n, of)}
      className="inline-flex items-end gap-1.5"
    >
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className="relative h-5 w-2.5 overflow-hidden rounded-[3px] bg-stone ring-1 ring-seam ring-inset">
          <motion.span
            className="absolute inset-x-0 bottom-0 bg-gild shadow-[0_0_10px_var(--color-gild)]"
            initial={false}
            animate={{ height: i < n ? "100%" : "0%" }}
            transition={{ type: "spring", stiffness: 260, damping: 22, delay: i < n ? 0.04 * i : 0 }}
          />
        </span>
      ))}
    </div>
  );
}
