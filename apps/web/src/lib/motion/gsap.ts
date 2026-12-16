"use client";

// GSAP setup, shared by every animated component (DESIGN.md section 7). Import gsap and the hooks from here, never
// from "gsap" directly, so the plugins are registered exactly once and only in the browser.
//
// Rules this module encodes:
// - Content is server-rendered in its final state; animations are `from` tweens that only run on the client, so a
//   page without JavaScript (or with failed JavaScript) is whole.
// - All GSAP code runs inside useGSAP with a scope ref, so selectors stay inside the component and everything
//   (tweens, timelines, ScrollTriggers) is reverted on unmount and on route change.
// - Every animation is set up through gsap.matchMedia with the queries below, so `prefers-reduced-motion: reduce`
//   gets its own (static or opacity-only) branch and a change of preference reverts and re-runs the setup.
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { DependencyList, RefObject } from "react";

let registered = false;

/** Registers useGSAP, ScrollTrigger and DrawSVG once. A no-op during server rendering. */
export function registerGsap(): void {
  if (registered || typeof window === "undefined") return;
  gsap.registerPlugin(useGSAP, ScrollTrigger, DrawSVGPlugin);
  registered = true;
}
registerGsap();

/** The media conditions every setup receives. Desktop and mobile split at the same 768 px step as the type scale. */
export const MOTION_QUERIES = {
  motionOk: "(prefers-reduced-motion: no-preference)",
  reduceMotion: "(prefers-reduced-motion: reduce)",
  isDesktop: "(min-width: 768px)",
  isMobile: "(max-width: 767.98px)",
} as const;

export type MotionConditions = { [K in keyof typeof MOTION_QUERIES]: boolean };

/** Eases and durations named in DESIGN.md section 7. No bounce, no elastic, no back. */
export const EASE = {
  /** Lines that draw (ruler baseline, block axis). */
  draw: "power2.inOut",
  /** Marks that stamp in (ticks, markers, the inverted 1 sat cell). */
  stamp: "expo.out",
  /** Wipes and fills that answer a person (genesis plate fields, stepper rules). */
  wipe: "power2.out",
} as const;

export const DURATION = {
  feedback: 0.12,
  state: 0.24,
  wipeIn: 0.18,
  wipeOut: 0.12,
  /** Upper bound for a focal entrance. */
  entrance: 1.4,
} as const;

/**
 * useGSAP wrapped in gsap.matchMedia. `setup` runs once per matching set of conditions and receives them as
 * booleans; return a function for extra cleanup. Everything created inside is reverted on unmount, when a
 * dependency changes (with revertOnUpdate) and when a condition stops matching.
 *
 * Usage:
 *   const root = useRef<HTMLDivElement>(null);
 *   useMotion(({ reduceMotion }) => {
 *     if (reduceMotion) { gsap.from(".readout", { autoAlpha: 0, duration: 0.2 }); return; }
 *     gsap.timeline().from(".axis", { drawSVG: "0%", duration: 0.9, ease: EASE.draw });
 *   }, { scope: root });
 */
export function useMotion(
  setup: (conditions: MotionConditions) => void | (() => void),
  { scope, dependencies = [], revertOnUpdate = false }: { scope: RefObject<Element | null>; dependencies?: DependencyList; revertOnUpdate?: boolean },
) {
  return useGSAP(
    () => {
      const mm = gsap.matchMedia(scope.current ?? undefined);
      mm.add(
        MOTION_QUERIES,
        (context) => setup(context.conditions as MotionConditions),
        scope.current ?? undefined,
      );
      return () => mm.revert();
    },
    { scope, dependencies: [...dependencies], revertOnUpdate },
  );
}

/**
 * True the first time `key` is asked for in this browser session, false after. For entrances that play once per
 * session (the hero's decimal shift). Storage errors (private mode) count as "already played", so nothing animates.
 */
export function firstThisSession(key: string): boolean {
  try {
    const k = `motion:${key}`;
    if (window.sessionStorage.getItem(k)) return false;
    window.sessionStorage.setItem(k, "1");
    return true;
  } catch {
    return false;
  }
}

export { gsap, ScrollTrigger, DrawSVGPlugin, useGSAP };
