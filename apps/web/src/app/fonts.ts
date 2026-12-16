import localFont from "next/font/local";
import { GeistMono } from "geist/font/mono";

// Self-hosted through next/font, so builds and pages need no font CDN.
// Archivo is the one family for display, headings, body and labels. The file is the latin subset of the
// variable font with both axes (wght 100–900, wdth 62–125), from @fontsource-variable/archivo.
// Licence: SIL Open Font License 1.1 (src/fonts/Archivo-OFL.txt).
export const archivo = localFont({
  src: "../../node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2",
  variable: "--font-archivo",
  weight: "100 900",
  style: "normal",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

// Geist Mono, only for machine text: addresses, hashes, transaction ids and raw integers in inputs.
// Licence: SIL Open Font License 1.1 (src/fonts/Geist-OFL.txt).
export const geistMono = GeistMono;
