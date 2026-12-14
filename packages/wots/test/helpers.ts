import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hex } from "../src/index.js";

export const KAT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "kat");

export function loadKat<T>(name: string): T {
  return JSON.parse(readFileSync(join(KAT_DIR, name), "utf8")) as T;
}

export interface KatTree {
  tree: number;
  masterIndex: number;
  master: Hex;
  chainId: number;
  vault: Hex;
  epoch: number;
  ctx: Hex;
  skSeed: Hex;
  pubSeed: Hex;
  merkleRoot: Hex;
  root: Hex;
  nodesKeccak: Hex;
  leaves: { leaf: number; pkLeaf: Hex }[];
}
export interface KatSig {
  tree: number;
  masterIndex: number;
  chainId: number;
  epoch: number;
  leaf: number;
  digestName: string;
  digest: Hex;
  digits: number[];
  root: Hex;
  sig: Hex;
}
export interface KatCorrupted {
  tree: number;
  corruption: string;
  expected: false;
  digest: Hex;
  root: Hex;
  leaf: number;
  sig: Hex;
}
export interface WotsKat {
  meta: Record<string, unknown>;
  params: Record<string, number>;
  sanity: { name: string; digest: Hex; checksum: number; digits: number[] }[];
  trees: KatTree[];
  signatures: KatSig[];
  corrupted: KatCorrupted[];
}
export interface ProofVector {
  no: number;
  corruption: string;
  expected: boolean;
  digest: Hex;
  root: Hex;
  leaf: number;
  sig: Hex;
}
