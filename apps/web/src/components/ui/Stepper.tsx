"use client";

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
    // Only after the person has interacted with the page: a step found on load is not feedback, and the browser
    // refuses (and logs) a vibration without a prior tap.
    const active = typeof navigator !== "undefined" && (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
    if (prev.current !== activeKey && activeKey !== null && active && "vibrate" in navigator) {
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
                <span
                  className={cx(
                    "absolute inset-0 bg-bone transition-transform duration-[240ms] ease-out",
                    horizontal ? "origin-left" : "origin-top",
                    s.state === "done" ? "scale-100" : horizontal ? "scale-x-0" : "scale-y-0",
                  )}
                />
              </span>
            )}
            <span
              className={cx(
                "relative z-10 grid size-6 shrink-0 place-items-center rounded-full border text-[0.75rem] font-mono font-medium [font-stretch:100%]",
                s.state === "done" && "border-gild bg-gild text-ink",
                s.state === "current" && "border-bone bg-bone text-ink",
                s.state === "pending" && "border-rule bg-moss text-lichen",
                s.state === "failed" && "border-ember bg-ember text-ink",
              )}
            >
              {s.state === "done" ? <IconCheck width={13} height={13} /> : s.state === "failed" ? <IconClose width={12} height={12} /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={cx("block text-sm", s.state === "pending" ? "text-lichen" : "text-bone")}>{s.label}</span>
              <span className="sr-only">: {stateText[s.state]}</span>
              {s.detail && <span className="mt-0.5 block text-xs text-lichen">{s.detail}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
