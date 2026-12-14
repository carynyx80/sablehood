import localFont from "next/font/local";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";

// Instrument Serif (OFL-1.1, see src/fonts/InstrumentSerif-OFL.txt), self-hosted so builds need no font CDN.
export const instrument = localFont({
  src: [
    { path: "../fonts/InstrumentSerif-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/InstrumentSerif-Italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

export const geistSans = GeistSans;
export const geistMono = GeistMono;
