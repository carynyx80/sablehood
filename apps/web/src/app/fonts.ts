import { GeistMono } from "geist/font/mono";
import { GeistPixelSquare } from "geist/font/pixel";
import { GeistSans } from "geist/font/sans";

// Self-hosted through next/font (the geist package ships the files), so builds and pages need no font CDN.
// Licence: SIL Open Font License 1.1 (src/fonts/Geist-OFL.txt).
// Display and UI: Geist Sans (variable weight), a precise grotesk set tight for headlines and open for body text.
export const geistSans = GeistSans;
// Mono: Geist Mono for numbers, hashes, addresses, labels and code.
export const geistMono = GeistMono;
// Pixel: Geist Pixel Square, used sparingly for terminal accents in the intro and hero illustration.
export const geistPixel = GeistPixelSquare;
