"use client";

import { useRef, type ReactNode } from "react";
import { EASE, gsap, useMotion } from "@/lib/motion/gsap";

/**
 * M2 (DESIGN.md section 7): when the register scrolls into view, once, the block axis draws in 0.9 s and each part's
 * marker stamps in at the moment the line reaches its block, so the timing is the data. Labels, sentences and links
 * are never animated. Reduced motion: the drawn state, no movement.
 */
export function RegisterMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useMotion(
    ({ reduceMotion, isDesktop }) => {
      if (reduceMotion || !root.current) return;
      const q = gsap.utils.selector(root);
      const AXIS = 0.9;
      const tl = gsap.timeline({ scrollTrigger: { trigger: root.current, start: "top 65%", once: true } });
      if (isDesktop) {
        tl.from(q(".reg-axis"), { scaleX: 0, duration: AXIS, ease: EASE.draw }, 0);
        for (const m of q(".reg-mark") as HTMLElement[]) {
          const at = m.dataset.at === undefined ? 1 : Number(m.dataset.at);
          tl.from(m, { scale: 0, duration: 0.25, ease: EASE.stamp }, AXIS * at);
        }
      } else {
        const rails = (q(".reg-rail") as HTMLElement[]).filter((r) => !r.dataset.dashed);
        if (rails.length) tl.from(rails, { scaleY: 0, duration: AXIS / rails.length, ease: "none", stagger: AXIS / rails.length }, 0);
        for (const m of q(".reg-mark-m") as HTMLElement[]) {
          const at = m.dataset.at === undefined ? 1 : Number(m.dataset.at);
          tl.from(m, { scale: 0, duration: 0.25, ease: EASE.stamp }, AXIS * at);
        }
      }
    },
    { scope: root },
  );
  return <div ref={root}>{children}</div>;
}
