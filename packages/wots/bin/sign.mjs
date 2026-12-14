#!/usr/bin/env node
// Foundry `vm.ffi` helper: signs a digest with the WOTS+ tree derived from a master secret.
//
//   node packages/wots/bin/sign.mjs <master 0x32B> <chainId> <vault 0x20B> <epoch> <leaf> <digest 0x32B>
//
// Prints 0x + abi.encode(bytes32 root, bytes sig) on stdout (no newline issues for vm.ffi:
// a single hex line). Requires `pnpm --filter @sablehold/wots build` (imports ../dist).
// Built trees (public nodes only, no secret material) are cached under
// <os tmpdir>/sablehold-wots-cache/<keccak256(skSeed ‖ pubSeed)>.nodes and re-validated on load.
// This tool signs without a ledger: it is for tests with public test seeds only.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters } from "viem";
import {
  H,
  buildTree,
  concatBytes,
  deriveSeeds,
  sign,
  toBytes,
  toHex,
  treeFromNodes,
} from "../dist/index.js";

function fail(msg) {
  process.stderr.write(`sign.mjs: ${msg}\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length !== 6) {
  fail("usage: sign.mjs <master> <chainId> <vault> <epoch> <leaf> <digest>");
}
const [masterHex, chainIdStr, vaultHex, epochStr, leafStr, digestHex] = args;
const parseUint = (s, name) => {
  if (!/^(0x[0-9a-fA-F]+|[0-9]+)$/.test(s)) fail(`${name} must be an unsigned integer`);
  return BigInt(s);
};

let master, vault, digest;
try {
  master = toBytes(masterHex, 32);
  vault = toBytes(vaultHex, 20);
  digest = toBytes(digestHex, 32);
} catch (e) {
  fail(e.message);
}
const chainId = parseUint(chainIdStr, "chainId");
const epoch = Number(parseUint(epochStr, "epoch"));
const leaf = Number(parseUint(leafStr, "leaf"));
if (epoch > 0xffffffff) fail("epoch out of u32 range");
if (leaf > 1023) fail("leaf out of range (0..1023)");

const seeds = deriveSeeds(master, chainId, vault, epoch);
const cacheDir = join(tmpdir(), "sablehold-wots-cache");
const key = toHex(H(concatBytes(toBytes(seeds.skSeed), toBytes(seeds.pubSeed)))).slice(2);
const file = join(cacheDir, `${key}.nodes`);

let tree;
try {
  tree = treeFromNodes(seeds.pubSeed, new Uint8Array(readFileSync(file)));
} catch {
  tree = buildTree(seeds);
  try {
    mkdirSync(cacheDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, tree.nodes);
    renameSync(tmp, file);
  } catch {
    // cache is an optimisation only
  }
}

const sig = sign(tree, seeds.skSeed, leaf, digest);
process.stdout.write(
  encodeAbiParameters([{ type: "bytes32" }, { type: "bytes" }], [tree.root, sig]),
);
