import { brand } from "@/config";

/** Geometry of the mark (viewBox 0 0 64 64): a shield whose body folds into an S. */
export const MARK = {
  /** One closed shape: the shield's top edge and sides, cut by two wedges into the letter S. */
  shield: "M32.03 6L53.26 13.92V23.4L32.03 15.55L21.46 19.65L52.51 31.45C50.32 42.17 43.5 51.04 32.03 58C20.57 51.04 14.5 42.17 12.24 33.09L24.73 37.94Q27.8 42.51 32.03 45.78Q36.67 42.17 39.61 37.05L11.08 25.99Q10.74 20.33 10.74 13.92Z",
} as const;

/** The mark, flat: a lime shield folded into an S. Same art as public/brand. */
export function Mark({ size = 28, title, className }: { size?: number; title?: string; className?: string }) {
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
      <path d={MARK.shield} fill="var(--color-gild)" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span translate="no" className={`text-[1.3125rem] font-extrabold leading-none tracking-[-0.035em] text-gild ${className}`}>
      {brand.name}
    </span>
  );
}
