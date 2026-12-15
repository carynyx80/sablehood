"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { copy } from "@/config";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { useSound } from "../providers/SoundProvider";

const LEAVES = 16;

/**
 * "Burn a key": a labelled simulation on a 16-leaf demo tree. Nothing here touches a chain or real keys.
 * It shows the one rule that matters: a leaf signs once, and is refused forever after.
 */
export function BurnKeyToy() {
  const [used, setUsed] = useState<Set<number>>(() => new Set());
  const [last, setLast] = useState<{ leaf: number; ok: boolean } | null>(null);
  const burn = useSound("burn");
  const alarm = useSound("alarm");
  const t = copy.landing.hold;

  const sign = (leaf: number) => {
    if (used.has(leaf)) {
      setLast({ leaf, ok: false });
      alarm();
      return;
    }
    setUsed((u) => new Set(u).add(leaf));
    setLast({ leaf, ok: true });
    burn();
  };

  return (
    <div className="card p-5 shadow-lift sm:p-7" data-testid="burn-toy">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[1.7rem] text-bone">{t.toyTitle}</h3>
        <Badge tone="frost">{copy.badges.simulation}</Badge>
      </div>
      <p className="mt-1 text-sm text-ash">{t.toyLabel}</p>

      <svg viewBox="0 0 320 54" className="mt-6 h-auto w-full overflow-visible" aria-hidden>
        {Array.from({ length: 8 }, (_, i) => {
          const x1 = 20 + i * 40;
          const x0a = 10 + i * 40, x0b = 30 + i * 40;
          return (
            <g key={i} stroke="var(--color-seam-strong)" fill="none">
              <path d={`M${x0a} 54 L${x1} 40 L${x0b} 54`} />
            </g>
          );
        })}
        {Array.from({ length: 4 }, (_, i) => (
          <path key={i} d={`M${20 + i * 80} 40 L${40 + i * 80} 26 L${60 + i * 80} 40`} stroke="var(--color-seam-strong)" fill="none" />
        ))}
        <path d="M40 26 L80 14 L120 26 M200 26 L240 14 L280 26" stroke="var(--color-seam-strong)" fill="none" />
        <path d="M80 14 L160 3 L240 14" stroke="var(--color-gild)" strokeOpacity=".55" fill="none" />
        <circle cx="160" cy="3" r="3.5" fill="var(--color-gild)" />
      </svg>

      <ul className="mt-1 grid grid-cols-8 gap-1.5 sm:gap-2" aria-label={t.toyHint}>
        {Array.from({ length: LEAVES }, (_, leaf) => {
          const burned = used.has(leaf);
          return (
            <li key={leaf}>
              <motion.button
                type="button"
                onClick={() => sign(leaf)}
                whileTap={{ scale: 0.92 }}
                aria-pressed={burned}
                aria-label={t.toyKeyLabel(leaf, burned)}
                className={cx(
                  "relative grid aspect-square w-full min-h-11 place-items-center rounded-xl border font-mono text-[0.72rem] font-medium transition-colors",
                  burned ? "border-ember/25 bg-ember/10 text-ember" : "border-transparent bg-stone text-ash hover:border-gild/30 hover:bg-gild/8 hover:text-gild",
                )}
              >
                {leaf}
                <AnimatePresence>
                  {burned && last?.leaf === leaf && last.ok && (
                    <motion.span
                      key="flash"
                      className="absolute inset-0 rounded-xl bg-gild"
                      initial={{ opacity: 0.8, scale: 1 }}
                      animate={{ opacity: 0, scale: 1.25 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.5 }}
                    />
                  )}
                </AnimatePresence>
              </motion.button>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 min-h-12 text-sm" aria-live="polite">
        {last === null ? (
          <p className="text-ash">{t.toyHint}</p>
        ) : last.ok ? (
          <p className="text-bone">{t.toySigned(last.leaf)}</p>
        ) : (
          <p className="text-ember">{t.toyRefused}</p>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ash tnum">{t.toyUsed(used.size, LEAVES)}</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setUsed(new Set());
            setLast(null);
          }}
        >
          {t.toyReset}
        </Button>
      </div>
    </div>
  );
}
