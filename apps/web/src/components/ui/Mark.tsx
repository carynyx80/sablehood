import { brand } from "@/config";

/** Geometry of the mark (viewBox 0 0 64 64): a heraldic shield, printed twice slightly out of register. */
export const MARK = {
  /** The shield. "Sable" is heraldry's word for black; the hood that keeps BTC. */
  shield: "M11 8h40v20c0 15-9.5 23.5-20 28.5C20.5 51.5 11 43 11 28z",
  /** The same shield offset down-right in bark: the underprint showing from behind. */
  under: "M15 12h40v20c0 15-9.5 23.5-20 28.5C24.5 55.5 15 47 15 32z",
  /** The sat sign cut through the shield: one vertical stroke crossed by three bars. */
  stem: { x: 29.5, y: 13, w: 3, h: 38 },
  bars: [20.5, 28.2, 35.9],
  bar: { x: 20, w: 22, h: 3.6 },
} as const;

/** The mark, flat: a lime shield with the sat sign cut through it and its bark underprint offset behind. Same art as public/brand. */
export function Mark({ size = 28, title, className }: { size?: number; title?: string; className?: string }) {
  const t = brand.theme;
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
      <path d={MARK.under} fill={t.bark} />
      <path d={MARK.shield} fill="var(--color-gild)" />
      <rect x={MARK.stem.x} y={MARK.stem.y} width={MARK.stem.w} height={MARK.stem.h} fill={t.ink} />
      {MARK.bars.map((y) => (
        <rect key={y} x={MARK.bar.x} y={y} width={MARK.bar.w} height={MARK.bar.h} fill={t.ink} />
      ))}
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
