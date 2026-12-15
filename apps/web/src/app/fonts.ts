import localFont from "next/font/local";
import { GeistMono } from "geist/font/mono";

// Self-hosted so builds need no font CDN. Licences: src/fonts/*-OFL.txt (SIL Open Font License 1.1).
// Display: Fraunces (variable: optical size + weight), a soft, airy serif for headlines and figures.
export const fraunces = localFont({
  src: [
    { path: "../fonts/Fraunces-Variable.woff2", weight: "300 700", style: "normal" },
    { path: "../fonts/Fraunces-Variable-Italic.woff2", weight: "300 700", style: "italic" },
  ],
  variable: "--font-fraunces",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

// UI: Plus Jakarta Sans (variable weight), crisp and friendly at small sizes, with tabular figures.
export const jakarta = localFont({
  src: [{ path: "../fonts/PlusJakartaSans-Variable.woff2", weight: "200 800", style: "normal" }],
  variable: "--font-jakarta",
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

// Mono: Geist Mono for hashes, addresses and code.
export const geistMono = GeistMono;
