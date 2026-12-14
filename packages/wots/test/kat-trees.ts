// Shared body of the kat-master-*.test.ts files (split per master so Vitest runs them in parallel).
import { describe, expect, it } from "vitest";
import {
  H,
  buildTree,
  ctxBytes,
  deriveSeeds,
  digits,
  pkLeaf,
  sign,
  toHex,
  treeNode,
  verify,
  type Tree,
} from "../src/index.js";
import { type WotsKat, loadKat } from "./helpers.js";

const kat = loadKat<WotsKat>("wots.json");

export function runTreeKats(masterIndex: number): void {
  for (const t of kat.trees.filter((x) => x.masterIndex === masterIndex)) {
    describe(`tree ${t.tree} (M${t.masterIndex}, chain ${t.chainId}, epoch ${t.epoch})`, () => {
      let tree: Tree;
      const seeds = deriveSeeds(t.master, t.chainId, t.vault, t.epoch);

      it("master, ctx and seeds", () => {
        const prefix = new TextEncoder().encode("sablehold kat master ");
        const idx = new Uint8Array(4);
        new DataView(idx.buffer).setUint32(0, t.masterIndex, false);
        expect(toHex(H(prefix, idx))).toBe(t.master);
        expect(toHex(ctxBytes(t.chainId, t.vault, t.epoch))).toBe(t.ctx);
        expect(seeds.skSeed).toBe(t.skSeed);
        expect(seeds.pubSeed).toBe(t.pubSeed);
      });

      it("buildTree: root, merkleRoot, pubSeed, all 2,047 nodes", () => {
        let calls = 0;
        let last = 0;
        tree = buildTree(seeds, (done, total) => {
          calls++;
          expect(done).toBeGreaterThan(last);
          expect(done).toBeLessThanOrEqual(total);
          last = done;
        });
        expect(calls).toBe(1024 + 10 + 1);
        expect(tree.root).toBe(t.root);
        expect(tree.merkleRoot).toBe(t.merkleRoot);
        expect(tree.pubSeed).toBe(t.pubSeed);
        expect(tree.nodes.length).toBe(2047 * 32);
        expect(toHex(H(tree.nodes))).toBe(t.nodesKeccak);
        expect(toHex(treeNode(tree, 10, 0))).toBe(t.merkleRoot);
      });

      it("pkLeaf of the 6 chosen leaves", () => {
        for (const l of t.leaves) {
          expect(toHex(treeNode(tree, 0, l.leaf))).toBe(l.pkLeaf);
        }
        expect(toHex(pkLeaf(seeds, 511))).toBe(t.leaves.find((l) => l.leaf === 511)!.pkLeaf);
      });

      const sigs = kat.signatures.filter((s) => s.tree === t.tree);
      it(`signs and verifies all ${sigs.length} KAT signatures byte-for-byte`, () => {
        expect(sigs.length).toBe(24);
        for (const s of sigs) {
          expect(digits(s.digest)).toEqual(s.digits);
          expect(sign(tree, t.skSeed, s.leaf, s.digest)).toBe(s.sig);
          expect(verify(s.digest, s.root, s.leaf, s.sig)).toBe(true);
        }
      });

      const bad = kat.corrupted.filter((c) => c.tree === t.tree);
      it(`rejects all ${bad.length} corrupted vectors`, () => {
        expect(bad.length).toBe(10);
        for (const c of bad)
          expect(verify(c.digest, c.root, c.leaf, c.sig), c.corruption).toBe(false);
      });
    });
  }
}
