import type { ReactNode } from "react";
import type { Product } from "@/lib/products";

// Step glyphs for the "How it works" diagrams: 24 px grid, 1.6 stroke, drawn for this page.
const svg = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const GLYPHS: Record<Product, ReactNode[]> = {
  bridge: [
    // a Bitcoin payment leaving a wallet
    <svg key="b0" {...svg}>
      <path d="M9 6.5h4.2a2.4 2.4 0 0 1 0 4.8H9zM9 11.3h5a2.6 2.6 0 0 1 0 5.2H9zM9 6.5v10M10.5 4.5v2M13 4.5v2M10.5 16.5v2M13 16.5v2" />
    </svg>,
    // Bitcoin block headers, linked
    <svg key="b1" {...svg}>
      <rect x="2.5" y="8.5" width="5" height="7" rx="1.2" />
      <rect x="9.5" y="8.5" width="5" height="7" rx="1.2" />
      <rect x="16.5" y="8.5" width="5" height="7" rx="1.2" />
      <path d="M7.5 12h2M14.5 12h2" />
      <path d="M18 12l1 1 1.6-2" />
    </svg>,
    // sats minted on chain
    <svg key="b2" {...svg}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M14.4 9.4c-.4-.8-1.3-1.2-2.4-1.2-1.4 0-2.4.7-2.4 1.8 0 2.5 4.9 1.3 4.9 3.9 0 1.1-1 1.9-2.5 1.9-1.2 0-2.1-.5-2.5-1.3M12 6.9v1.3M12 15.8v1.3" />
    </svg>,
  ],
  trade: [
    // sats into a margin account
    <svg key="t0" {...svg}>
      <rect x="3.5" y="9" width="17" height="11" rx="2.5" />
      <path d="M12 3v8M9 8l3 3 3-3" />
      <path d="M16.5 15h1" />
    </svg>,
    // long or short
    <svg key="t1" {...svg}>
      <path d="M7 19V5M3.5 8.5 7 5l3.5 3.5" />
      <path d="M17 5v14M13.5 15.5 17 19l3.5-3.5" />
    </svg>,
    // result, in sats
    <svg key="t2" {...svg}>
      <path d="M3.5 17.5 9 12l3.5 3.5 8-8" />
      <path d="M15 7.5h5.5V13" />
      <path d="M3.5 20.5h17" />
    </svg>,
  ],
  pool: [
    // sats into the pool
    <svg key="p0" {...svg}>
      <path d="M12 3v7M9 7l3 3 3-3" />
      <path d="M3 15c2 0 2-1.5 4.5-1.5S10 15 12 15s2.5-1.5 4.5-1.5S19 15 21 15M3 19c2 0 2-1.5 4.5-1.5S10 19 12 19s2.5-1.5 4.5-1.5S19 19 21 19" />
    </svg>,
    // the other side of every trade
    <svg key="p1" {...svg}>
      <path d="M4 8h13l-3-3M20 16H7l3 3" />
    </svg>,
    // a queued withdrawal: hourglass
    <svg key="p2" {...svg}>
      <path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 4.5 4.5 5 4.5 8.5s-4.5 4-4.5 8.5M16.5 3.5c0 4.5-4.5 5-4.5 8.5s4.5 4 4.5 8.5" />
      <path d="M10 18.5h4" />
    </svg>,
  ],
};

export function StepGlyph({ product, step }: { product: Product; step: number }) {
  return <>{GLYPHS[product][step] ?? null}</>;
}
