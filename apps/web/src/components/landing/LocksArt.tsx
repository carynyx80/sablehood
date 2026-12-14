/** Illustrations for "two locks": an elliptic curve with a point, and a hash chain stitched link by link. */
export function CurveArt() {
  return (
    <svg viewBox="0 0 200 120" className="h-28 w-full" aria-hidden>
      <path d="M10 60h180M100 10v100" stroke="#ffffff14" />
      <path
        d="M60 60c0-26 14-44 34-44 22 0 34 20 64 20M60 60c0 26 14 44 34 44 22 0 34-20 64-20"
        fill="none"
        stroke="#8c877e"
        strokeWidth="1.6"
      />
      <circle cx="94" cy="16.5" r="4" fill="#ece6da" />
      <circle cx="140" cy="88" r="4" fill="#ece6da" />
      <path d="M94 16.5L140 88" stroke="#ece6da" strokeDasharray="3 4" strokeOpacity="0.5" />
    </svg>
  );
}

export function HashArt() {
  return (
    <svg viewBox="0 0 200 120" className="h-28 w-full" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i}>
          <rect x={10 + i * 31} y="48" width="22" height="22" rx="5" fill={i < 3 ? "#8fd8e822" : "#1c1c22"} stroke={i < 3 ? "#8fd8e8" : "#ffffff22"} />
          {i < 5 && <path d={`M${32 + i * 31} 59h9`} stroke="#8fd8e8" strokeOpacity="0.6" strokeDasharray="2 2" />}
        </g>
      ))}
      <text x="10" y="94" fontSize="9" fill="#8c877e" fontFamily="var(--font-geist-mono), monospace">
        H(H(H(…)))
      </text>
    </svg>
  );
}
