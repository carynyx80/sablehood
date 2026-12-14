import { brand } from "@/config";

/** The mark: a tall arched door whose single gold seam is broken by a keyhole notch. */
export function Mark({ size = 28, title, className }: { size?: number; title?: string; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path
        d="M17 58V25a15 15 0 0 1 30 0v33z"
        fill={brand.theme.stone}
        stroke={brand.theme.bone}
        strokeOpacity=".28"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M32 11.5V30M32 44.5V57" stroke={brand.theme.gild} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="32" cy="34.6" r="2.6" fill={brand.theme.gild} />
      <path d="M30.7 36.2 29.9 41.6h4.2l-.8-5.4z" fill={brand.theme.gild} />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`font-display text-[1.35rem] leading-none tracking-tight ${className}`}>{brand.name}</span>;
}
