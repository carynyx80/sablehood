"use client";

import { motion, useReducedMotion } from "motion/react";
import { launchCopy } from "@/config";
import { MARK } from "../ui/Mark";
import { cx } from "../ui/cx";

// A launch curve rising out of the bottom-left corner, passing behind the core. Shape only: no axes, no values.
const CURVE = "M28 446 C 150 440, 238 410, 300 336 S 400 170, 448 96";
const CURVE_AREA = `${CURVE} L448 452 L28 452 Z`;

/**
 * Hero illustration: BTC at the core of three rings (launch, hold, trade), the arch mark held inside it, and a
 * launch curve sweeping up behind. Decorative; it shows no numbers, prices or stats.
 */
export function HeroArt({ className }: { className?: string }) {
  const A = launchCopy.home.art;
  const still = useReducedMotion() ?? false;
  return (
    <div className={cx("relative mx-auto aspect-square w-full max-w-[540px]", className)} aria-hidden>
      {/* soft lime bloom behind the core */}
      <div className="absolute inset-[18%] rounded-full bg-gild/20 blur-[80px]" />

      <div className="ticks absolute inset-0 overflow-hidden rounded-[28px] border border-seam bg-sable/60 backdrop-blur-[2px]">
        <div className="scanlines absolute inset-0 opacity-60" />
        <svg viewBox="0 0 480 480" className="relative h-full w-full">
          <defs>
            <pattern id="hero-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="var(--color-bone)" strokeOpacity=".05" />
            </pattern>
            <linearGradient id="hero-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--color-gild)" stopOpacity=".28" />
              <stop offset="1" stopColor="var(--color-gild)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hero-stroke" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="var(--color-gild)" stopOpacity=".15" />
              <stop offset=".55" stopColor="var(--color-gild)" />
              <stop offset="1" stopColor="var(--color-sun)" />
            </linearGradient>
            <radialGradient id="hero-core" cx=".5" cy=".42" r=".6">
              <stop offset="0" stopColor="var(--color-gild)" stopOpacity=".26" />
              <stop offset=".6" stopColor="var(--color-gild)" stopOpacity=".06" />
              <stop offset="1" stopColor="var(--color-sable)" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="hero-arch" x1="0" y1="0" x2=".6" y2="1">
              <stop offset="0" stopColor="var(--color-gild-light)" />
              <stop offset=".55" stopColor="var(--color-gild)" />
              <stop offset="1" stopColor="var(--color-gild-deep)" />
            </linearGradient>
            <filter id="hero-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect width="480" height="480" fill="url(#hero-grid)" />

          {/* launch curve */}
          <motion.path
            d={CURVE_AREA}
            fill="url(#hero-area)"
            initial={still ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 1.2, delay: 0.9 }}
          />
          <motion.path
            d={CURVE}
            fill="none"
            stroke="url(#hero-stroke)"
            strokeWidth="2.5"
            strokeLinecap="round"
            filter="url(#hero-glow)"
            initial={still ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.6, delay: 0.3, ease: [0.65, 0, 0.35, 1] }}
          />
          {!still && (
            <circle r="4.5" fill="var(--color-sun)" filter="url(#hero-glow)">
              <animateMotion dur="5.5s" repeatCount="indefinite" path={CURVE} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines=".5 0 .5 1" />
            </circle>
          )}

          {/* rings: launch (outer), hold (middle), trade (inner) */}
          <g transform="translate(240 236)">
            <circle r="170" fill="none" stroke="var(--color-bone)" strokeOpacity=".09" />
            <circle r="122" fill="none" stroke="var(--color-bone)" strokeOpacity=".12" />
            <circle r="76" fill="url(#hero-core)" stroke="var(--color-gild)" strokeOpacity=".35" />
            <g className={still ? undefined : "animate-[spin-slow_38s_linear_infinite]"}>
              <circle r="170" fill="none" stroke="var(--color-gild)" strokeOpacity=".55" strokeDasharray="2 10" />
              <circle cx="0" cy="-170" r="5" fill="var(--color-gild)" filter="url(#hero-glow)" />
            </g>
            <g className={still ? undefined : "animate-[spin-slow_26s_linear_infinite_reverse]"}>
              <path d="M-122 0 A122 122 0 0 1 86 -86" fill="none" stroke="var(--color-gild)" strokeWidth="1.5" strokeOpacity=".8" />
              <circle cx="86" cy="-86" r="4" fill="var(--color-gild)" />
            </g>
            <g className={still ? undefined : "animate-[spin-slow_18s_linear_infinite]"}>
              <circle cx="0" cy="76" r="3" fill="var(--color-frost)" />
            </g>

            {/* the arch, held at the core */}
            <g transform="translate(-48 -58) scale(1.5)">
              <path d={MARK.arch} fill="url(#hero-arch)" filter="url(#hero-glow)" />
              <path d={MARK.seam} stroke="var(--color-sable)" strokeWidth="2.6" strokeLinecap="round" />
              <circle cx={MARK.key.cx} cy={MARK.key.cy} r={MARK.key.r} fill="var(--color-sable)" />
              <path d={MARK.keyhole} fill="var(--color-sable)" />
            </g>
          </g>

          {/* crosshair ticks at the core */}
          <path d="M240 412v14M50 236h14M416 236h14" stroke="var(--color-gild)" strokeOpacity=".6" />
        </svg>
      </div>

      <Chip className="top-[7%] left-[6%]" title={A.launch} sub={A.launchSub} delay={0} still={still} />
      <Chip className="top-[40%] -right-[3%] sm:-right-[7%]" title={A.hold} sub={A.holdSub} delay={-2.2} still={still} />
      <Chip className="bottom-[8%] left-[4%] sm:-left-[6%]" title={A.trade} sub={A.tradeSub} delay={-4.4} still={still} />

      <div className="absolute right-[6%] bottom-[5%] flex items-center gap-2 font-mono text-[0.64rem] tracking-[0.16em] text-ash uppercase">
        <span className="h-px w-6 bg-gild" />
        {A.curve}
      </div>
      <div className="absolute top-[6%] right-[6%] flex items-center gap-2 font-mono text-[0.64rem] tracking-[0.16em] text-ash uppercase">
        <span className="size-1.5 rounded-full bg-gild shadow-[0_0_8px_var(--color-gild)]" />
        {A.network}
      </div>
    </div>
  );
}

function Chip({ className, title, sub, delay, still }: { className: string; title: string; sub: string; delay: number; still: boolean }) {
  return (
    <div
      className={cx(
        "absolute flex items-center gap-3 rounded-[14px] border border-seam bg-pelt/85 py-2 pr-4 pl-2 shadow-float backdrop-blur-md",
        !still && "float-soft",
        className,
      )}
      style={{ animationDelay: `${delay}s` }}
    >
      <span className="grid size-8 place-items-center rounded-[10px] bg-gild/12 ring-1 ring-gild/30 ring-inset">
        <span className="size-2 rotate-45 bg-gild shadow-[0_0_10px_var(--color-gild)]" />
      </span>
      <span className="flex flex-col">
        <span className="text-[0.86rem] leading-tight font-semibold whitespace-nowrap text-bone">{title}</span>
        <span className="font-mono text-[0.64rem] leading-tight whitespace-nowrap text-ash">{sub}</span>
      </span>
    </div>
  );
}
