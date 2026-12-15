import { useId } from "react";
import { brand } from "@/config";

/** Geometry of the mark (viewBox 0 0 64 64), shared with the intro, which draws it line by line. */
export const MARK = {
  arch: "M14 56V31a18 18 0 0 1 36 0v25z",
  seam: "M32 17.5V30M32 42V56",
  keyhole: "M30.3 36.6 29.4 42.4h5.2l-.9-5.8z",
  key: { cx: 32, cy: 35, r: 3.5 },
  orbit: { cx: 50, cy: 13.5, r: 6.2, dot: 2.4 },
} as const;

/**
 * The mark: a lime arch (the hold) with a black seam broken by a keyhole, and a ringed sat in orbit beside it.
 * Same art as the mark file in public/brand.
 */
export function Mark({ size = 28, title, className }: { size?: number; title?: string; className?: string }) {
  const t = brand.theme;
  // A unique gradient id per instance: a shared id would resolve to a copy inside a hidden sidebar and not paint.
  const gid = `sb-mark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className ? `shrink-0 ${className}` : "shrink-0"}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={gid} x1="18" y1="12" x2="46" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--color-gild-light)" />
          <stop offset=".55" stopColor="var(--color-gild)" />
          <stop offset="1" stopColor="var(--color-gild-deep)" />
        </linearGradient>
      </defs>
      <circle cx={MARK.orbit.cx} cy={MARK.orbit.cy} r={MARK.orbit.r} fill="none" stroke="var(--color-gild)" strokeWidth="1.8" />
      <circle cx={MARK.orbit.cx} cy={MARK.orbit.cy} r={MARK.orbit.dot} fill="var(--color-gild)" />
      <path d={MARK.arch} fill={`url(#${gid})`} />
      <path d={MARK.seam} stroke={t.onAccent} strokeWidth="2.8" strokeLinecap="round" />
      <circle cx={MARK.key.cx} cy={MARK.key.cy} r={MARK.key.r} fill={t.onAccent} />
      <path d={MARK.keyhole} fill={t.onAccent} />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-display text-[1.22rem] leading-none font-semibold tracking-[-0.04em] text-bone ${className}`}>
      {brand.name}
    </span>
  );
}
