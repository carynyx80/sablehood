// Source hygiene checks for apps/web (build prompt rules):
//  1. The literal brand name appears only in src/config/ and MDX content (everything else imports it).
//  2. Banned marketing words appear nowhere in apps/web/src or packages/config/src/copy.ts.
//  3. No TODO / FIXME / mock / dummy / lorem in apps/web/src.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const copyFiles = ["copy.ts", "copy-perps.ts", "copy-launch.ts", "copy-preview.ts", "copy-govern.ts"].map((f) => join(root, "../../packages/config/src", f));

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === "generated" || n === "fonts") return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const brandName = new RegExp(["Sable", "ho(?:l|o)d"].join(""), "i");
const banned = [
  "unhackable",
  "military-grade",
  "military grade",
  "guaranteed",
  "risk-free",
  "risk free",
  "trustless bridge",
  "insured",
  "passive income",
  "apy guaranteed",
  "to the moon",
  "get rich",
];
const hygiene = /\b(TODO|FIXME|lorem|ipsum|dummy|mock(ed|s)?)\b/i;

const problems = [];
const files = walk(src).filter((f) => /\.(tsx?|mdx|css|mjs)$/.test(f));
for (const f of files) {
  const rel = relative(root, f);
  const text = readFileSync(f, "utf8");
  const lines = text.split("\n");
  const allowBrand = rel.startsWith("src/config/") || f.endsWith(".mdx");
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    if (!allowBrand && brandName.test(line.replace(/@sablehood\//gi, ""))) problems.push(`${at} brand name literal: ${line.trim()}`);
    if (hygiene.test(line)) problems.push(`${at} placeholder marker: ${line.trim()}`);
    const low = line.toLowerCase();
    for (const w of banned) if (low.includes(w)) problems.push(`${at} banned word "${w}"`);
  });
}
for (const copyFile of copyFiles)
  readFileSync(copyFile, "utf8")
    .split("\n")
    .forEach((line, i) => {
      const low = line.toLowerCase();
      for (const w of banned) if (low.includes(w)) problems.push(`${relative(join(root, "../.."), copyFile)}:${i + 1} banned word "${w}"`);
    });

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s).`);
  process.exit(1);
}
console.log(`check-src: ${files.length} files clean.`);
