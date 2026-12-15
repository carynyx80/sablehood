"use client";

import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Tooltip for the icon rail. Positioned with fixed coordinates so the rail's overflow does not clip it. */
export function RailTooltip({ label, enabled, children, className }: { label: string; enabled: boolean; children: ReactNode; className?: string }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const show = useCallback(
    (el: HTMLElement) => {
      if (!enabled) return;
      const r = el.getBoundingClientRect();
      setPos({ x: r.right + 10, y: r.top + r.height / 2 });
    },
    [enabled],
  );
  const hide = useCallback(() => setPos(null), []);
  return (
    <div
      className={className}
      onPointerEnter={(e) => show(e.currentTarget)}
      onPointerLeave={hide}
      onFocusCapture={(e) => show(e.currentTarget)}
      onBlurCapture={hide}
    >
      {children}
      {enabled &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            role="tooltip"
            style={{ left: pos.x, top: pos.y }}
            className="pointer-events-none fixed z-[90] -translate-y-1/2 rounded-xl bg-bone px-3 py-1.5 text-[0.82rem] font-medium whitespace-nowrap text-on-accent shadow-lift"
          >
            {label}
          </span>,
          document.body,
        )}
    </div>
  );
}
