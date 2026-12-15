/** Illustrations for "two locks": an elliptic curve with a point, and a hash chain stitched link by link. */
export function CurveArt() {
  return (
    <div className="grid h-32 place-items-center rounded-[14px] border border-seam bg-lilac">
      <svg viewBox="0 0 200 120" className="h-28 w-full" aria-hidden>
        <path d="M20 60h160M100 12v96" stroke="var(--color-bone)" strokeOpacity=".08" />
        <path
          d="M60 60c0-26 14-44 34-44 22 0 34 20 64 20M60 60c0 26 14 44 34 44 22 0 34-20 64-20"
          fill="none"
          stroke="var(--color-ash)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path d="M94 16.5L140 88" stroke="var(--color-gild)" strokeDasharray="3 4" strokeOpacity="0.6" />
        <circle cx="94" cy="16.5" r="5" fill="var(--color-pelt)" stroke="var(--color-gild)" strokeWidth="2" />
        <circle cx="140" cy="88" r="5" fill="var(--color-gild)" />
      </svg>
    </div>
  );
}

export function HashArt() {
  return (
    <div className="grid h-32 place-items-center rounded-[14px] border border-seam bg-sky">
      <svg viewBox="0 0 200 120" className="h-28 w-full" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <g key={i}>
            <rect
              x={10 + i * 31}
              y="44"
              width="22"
              height="22"
              rx="7"
              fill={i < 3 ? "var(--color-frost)" : "var(--color-pelt)"}
              fillOpacity={i < 3 ? 0.9 - i * 0.2 : 1}
              stroke={i < 3 ? "none" : "var(--color-frost)"}
              strokeOpacity=".3"
            />
            {i < 5 && <path d={`M${32 + i * 31} 55h9`} stroke="var(--color-frost)" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="2 2" />}
          </g>
        ))}
        <text x="10" y="92" fontSize="10" fill="var(--color-frost)" fontFamily="var(--font-geist-mono), monospace">
          H(H(H(…)))
        </text>
      </svg>
    </div>
  );
}
