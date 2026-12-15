"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { copy } from "@/config";
import { IconCheck, IconClose } from "../icons";
import { cx } from "./cx";

export type StepState = "done" | "current" | "pending" | "failed";
export interface Step {
  key: string;
  label: string;
  state: StepState;
  detail?: string;
}

const stateText: Record<StepState, string> = {
  done: copy.components.stepDone,
  current: copy.components.stepCurrent,
  pending: copy.components.stepPending,
  failed: copy.components.stepFailed,
};

/**
 * Transaction stepper (vault, bridge, order lifecycle). Live states; a short haptic tick when the active
 * step changes on devices that support it.
 */
export function Stepper({ steps, label, orientation = "vertical" }: { steps: Step[]; label: string; orientation?: "vertical" | "horizontal" }) {
  const activeKey = steps.find((s) => s.state === "current" || s.state === "failed")?.key ?? null;
  const prev = useRef(activeKey);
  useEffect(() => {
    if (prev.current !== activeKey && activeKey !== null && typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate?.(8);
    }
    prev.current = activeKey;
  }, [activeKey]);

  const horizontal = orientation === "horizontal";
  return (
    <ol aria-label={label} className={cx("relative", horizontal ? "flex items-start gap-2" : "flex flex-col")}>
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        return (
          <li
            key={s.key}
            aria-current={s.state === "current" ? "step" : undefined}
            className={cx("relative flex", horizontal ? "flex-1 flex-col items-start gap-2" : "gap-3 pb-5 last:pb-0")}
          >
            {!last && (
              <span
                aria-hidden
                className={cx("absolute bg-seam", horizontal ? "left-7 right-0 top-3 h-px" : "left-3 top-7 bottom-0 w-px")}
              >
                <motion.span
                  className={cx("absolute bg-gild", horizontal ? "inset-y-0 left-0" : "inset-x-0 top-0")}
                  initial={false}
                  animate={horizontal ? { width: s.state === "done" ? "100%" : "0%" } : { height: s.state === "done" ? "100%" : "0%" }}
                  transition={{ type: "spring", stiffness: 160, damping: 26 }}
                />
              </span>
            )}
            <motion.span
              layout
              className={cx(
                "relative z-10 grid size-6 shrink-0 place-items-center rounded-full border font-mono text-[0.68rem] font-medium",
                s.state === "done" && "border-gild bg-gild text-on-accent shadow-[0_0_12px_-2px_var(--color-gild)]",
                s.state === "current" && "animate-[seam-pulse_1.6s_ease-out_infinite] border-gild bg-pelt text-gild",
                s.state === "pending" && "border-seam bg-pelt text-ash",
                s.state === "failed" && "border-ember bg-ember text-on-accent",
              )}
            >
              {s.state === "done" ? <IconCheck width={13} height={13} /> : s.state === "failed" ? <IconClose width={12} height={12} /> : i + 1}
            </motion.span>
            <span className="min-w-0">
              <span className={cx("block text-sm", s.state === "pending" ? "text-ash" : "text-bone")}>{s.label}</span>
              <span className="sr-only">: {stateText[s.state]}</span>
              {s.detail && <span className="mt-0.5 block text-xs text-ash">{s.detail}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
