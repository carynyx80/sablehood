#!/usr/bin/env node
// Opcode-aware scan of deployed bytecode (forge artifacts) for DELEGATECALL (0xf4) and SELFDESTRUCT (0xff).
// Walks the bytecode instruction by instruction so PUSH data is skipped (not a naive byte search).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const OUT = new URL("../packages/contracts/out", import.meta.url).pathname;
const SRC_PREFIX = "src/";
if (!existsSync(OUT)) { console.error("run forge build first"); process.exit(2); }

function scan(hex) {
  let code = Buffer.from(hex.replace(/^0x/, ""), "hex");
  // Strip the CBOR metadata trailer: its length is the final 2 bytes (big-endian).
  if (code.length >= 2) {
    const metaLen = code.readUInt16BE(code.length - 2);
    if (metaLen + 2 <= code.length) code = code.subarray(0, code.length - 2 - metaLen);
  }
  const hits = [];
  for (let i = 0; i < code.length; i++) {
    const op = code[i];
    if (op >= 0x60 && op <= 0x7f) { i += op - 0x5f; continue; }
    if (op === 0xf4) hits.push(["DELEGATECALL", i]);
    if (op === 0xff) hits.push(["SELFDESTRUCT", i]);
  }
  return hits;
}

let bad = 0, n = 0;
for (const dir of readdirSync(OUT)) {
  for (const f of readdirSync(join(OUT, dir))) {
    if (!f.endsWith(".json")) continue;
    const art = JSON.parse(readFileSync(join(OUT, dir, f), "utf8"));
    const target = art?.metadata?.settings?.compilationTarget ?? {};
    const srcPath = Object.keys(target)[0] ?? art?.ast?.absolutePath ?? "";
    if (Object.values(target)[0] && `${Object.values(target)[0]}.json` !== f) continue;
    if (!srcPath.startsWith(SRC_PREFIX)) continue;
    const hex = art?.deployedBytecode?.object;
    if (!hex || hex === "0x") continue;
    n++;
    const hits = scan(hex);
    if (hits.length) { bad++; console.error(`${srcPath}:${f} ${hits.map(([o, i]) => `${o}@${i}`).join(", ")}`); }
  }
}
if (n === 0) { console.error("check-opcodes: no contract artifacts under src/ found — refusing to pass vacuously"); process.exit(2); }
if (bad) process.exit(1);
console.log(`check-opcodes: ${n} deployed contracts clean (no DELEGATECALL / SELFDESTRUCT)`);
