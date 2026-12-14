import { GENESIS_HEADER_HEX } from "@/lib/btcHeader";

/** Static hero art: the door with engraved header lines (bytes of the labelled example header) behind it. */
export function HeroArt({ className }: { className?: string }) {
  const rows = GENESIS_HEADER_HEX.match(/.{1,32}/g) ?? [];
  return (
    <svg viewBox="0 0 360 440" className={className} aria-hidden>
      <defs>
        <linearGradient id="hero-door" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#1c1c22" />
          <stop offset="1" stopColor="#101014" />
        </linearGradient>
        <radialGradient id="hero-glow" cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="#e3b45f" stopOpacity="0.18" />
          <stop offset="1" stopColor="#e3b45f" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="360" height="440" fill="url(#hero-glow)" />
      <g fontFamily="var(--font-geist-mono), monospace" fontSize="9" fill="#ece6da" opacity="0.16">
        {rows.map((r, i) => (
          <text key={i} x="12" y={40 + i * 16} letterSpacing="2.5">
            {r}
          </text>
        ))}
      </g>
      <path d="M90 420V170a90 90 0 0 1 180 0v250z" fill="url(#hero-door)" stroke="#ece6da" strokeOpacity="0.18" />
      <path d="M180 82v150M180 268v150" stroke="#e3b45f" strokeWidth="1.8" />
      <circle cx="180" cy="246" r="6" fill="#e3b45f" />
      <path d="M177 251l-2 13h10l-2-13z" fill="#e3b45f" />
      <path d="M180 82v338" stroke="#e3b45f" strokeOpacity="0.25" strokeWidth="12" filter="blur(6px)" />
    </svg>
  );
}
