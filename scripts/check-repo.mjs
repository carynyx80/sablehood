#!/usr/bin/env node
// Repository policy checks (build prompt sections 0.3, 0.6, 15). Exit 1 on any violation.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP_DIRS = new Set(["node_modules", ".next", ".next-perps", "dist", "out", "cache", ".turbo", "lib", ".venv", "__pycache__", ".git", "test-results", "playwright-report"]);
const CODE_EXT = /\.(ts|tsx|js|mjs|cjs|jsx|sol|css|mdx?|json|html)$/;

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (CODE_EXT.test(name)) out.push(p);
  }
  return out;
}

const errors = [];
const rel = (p) => relative(ROOT, p);
const isTest = (p) => /(^|[\\/])(test|tests|e2e|__tests__)[\\/]|\.(test|spec)\.[tj]sx?$|\.t\.sol$/.test(rel(p));

// 1. Banned words: everywhere user-facing (apps, packages/config, docs except the spec and this guide).
const BANNED = [/unhackable/i, /military-grade/i, /\bguaranteed\b/i, /risk-free/i, /trustless bridge/i, /\binsured\b/i, /passive income/i, /APY guaranteed/i];
const bannedScope = [...walk(join(ROOT, "apps")), ...walk(join(ROOT, "packages/config"))]
  .filter((p) => !isTest(p) && !/[\\/]scripts[\\/]check-[^\\/]+$/.test(p));
for (const f of bannedScope) {
  const txt = readFileSync(f, "utf8");
  for (const re of BANNED) {
    // Allowed only when explicitly negated in an answer, e.g. "Is the bridge trustless? No." uses "trustless" alone.
    if (re.test(txt)) errors.push(`banned word ${re} in ${rel(f)}`);
  }
}

// 2. No stubs in production sources.
const STUB = /\b(TODO|FIXME|lorem|dummy)\b|\bmock(?!up)/i;
const prodSrc = [
  ...walk(join(ROOT, "apps")).filter((p) => rel(p).split(sep).includes("src")),
  ...walk(join(ROOT, "packages/contracts/src")),
].filter((p) => !isTest(p) && !/[\\/]e2e[\\/]/.test(p));
for (const f of prodSrc) {
  readFileSync(f, "utf8").split("\n").forEach((line, i) => {
    if (STUB.test(line)) errors.push(`stub marker in ${rel(f)}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}

// 3. Brand literal only in config/ and MDX content inside apps/*/src.
const appSrc = walk(join(ROOT, "apps")).filter((p) => rel(p).split(sep).includes("src") && !isTest(p));
for (const f of appSrc) {
  const r = rel(f);
  // src/generated/* is bundled from deployments/*.json (on-chain records, e.g. the LP token's name), not copy.
  if (r.split(sep).includes("config") || r.split(sep).includes("generated") || r.endsWith(".mdx") || r.endsWith(".md")) continue;
  const txt = readFileSync(f, "utf8").replace(/sablehood\/v1\/[a-z-]+/g, "").replace(/@sablehood\//g, "");
  if (/Sablehood|Sablehood|sbSATS/.test(txt)) errors.push(`brand literal outside config in ${r}`);
}

// 4. E2E wallet code must not be in a production web build.
const nextOut = join(ROOT, "apps/web/.next/static");
if (existsSync(nextOut) && process.env.CHECK_BUNDLE !== "0") {
  for (const f of walk(nextOut)) if (/E2E_WALLET/.test(readFileSync(f, "utf8"))) errors.push(`E2E_WALLET in production bundle ${rel(f)}`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`\n${errors.length} policy violation(s).`);
  process.exit(1);
}
console.log(`check-repo: OK (${bannedScope.length} user-facing files, ${prodSrc.length} production sources, ${appSrc.length} app sources scanned)`);
