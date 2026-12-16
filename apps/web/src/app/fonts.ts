import localFont from "next/font/local";

// Self-hosted through next/font from the @fontsource-variable packages, so builds and pages need no font CDN.
// Two families, roles in docs/design/DESIGN.md section 3.

// Libre Franklin: display, headings, body, UI and labels. Latin subset, wght 100–900 (the file has no other axis).
// Licence: SIL Open Font License 1.1 (src/fonts/LibreFranklin-OFL.txt).
export const franklin = localFont({
  src: "../../node_modules/@fontsource-variable/libre-franklin/files/libre-franklin-latin-wght-normal.woff2",
  variable: "--font-franklin",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: true,
  fallback: ["Arial", "Helvetica", "sans-serif"],
  adjustFontFallback: "Arial",
});

// The italic is used only for quotations (.type-quote), so it is not preloaded.
export const franklinItalic = localFont({
  src: "../../node_modules/@fontsource-variable/libre-franklin/files/libre-franklin-latin-wght-italic.woff2",
  variable: "--font-franklin-italic",
  weight: "100 900",
  style: "italic",
  display: "swap",
  preload: false,
  fallback: ["Arial", "Helvetica", "sans-serif"],
  adjustFontFallback: "Arial",
});

// Martian Mono: figures (sats, BTC, prices, blocks), addresses and hashes. The latin "wdth" file carries both axes,
// wght 100–800 and wdth 75–112.5. Libre Franklin has no tabular figures, so every column of figures is set in this.
// Licence: SIL Open Font License 1.1 (src/fonts/MartianMono-OFL.txt).
export const martian = localFont({
  src: "../../node_modules/@fontsource-variable/martian-mono/files/martian-mono-latin-wdth-normal.woff2",
  variable: "--font-martian",
  weight: "100 800",
  style: "normal",
  display: "swap",
  preload: true,
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
  adjustFontFallback: false,
  declarations: [{ prop: "font-stretch", value: "75% 112.5%" }],
});
