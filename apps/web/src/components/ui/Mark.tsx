import { useId } from "react";
import { brand } from "@/config";

/**
 * The mark: a soft arched door (the hold) in an indigo gradient, its single seam drawn in light and broken by a
 * keyhole, with a warm peach sun rising behind it. Same art as the mark file in public/brand.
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
        <linearGradient id={gid} x1="18" y1="10" x2="48" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--color-gild-light)" />
          <stop offset=".55" stopColor="var(--color-gild)" />
          <stop offset="1" stopColor="var(--color-gild-deep)" />
        </linearGradient>
      </defs>
      <circle cx="46.5" cy="16.5" r="8.5" fill="var(--color-sun)" />
      <path d="M15 54V28a17 17 0 0 1 34 0v26a5 5 0 0 1-5 5H20a5 5 0 0 1-5-5z" fill={`url(#${gid})`} />
      <path d="M32 15.5V29M32 42.5V55" stroke={t.onAccent} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="32" cy="34" r="3.3" fill={t.onAccent} />
      <path d="M30.4 35.6 29.5 41.4h5l-.9-5.8z" fill={t.onAccent} />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-display text-[1.32rem] leading-none font-medium tracking-[-0.02em] text-bone ${className}`}>
      {brand.name}
    </span>
  );
}
