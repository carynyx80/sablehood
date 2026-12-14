import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, describe, expect, it } from "vitest";
import {
  IndexedDbLedger,
  LeafAlreadySignedError,
  LeafRetiredError,
  MemoryLedger,
  TreeExhaustedError,
  buildTree,
  createSigner,
  deriveSeeds,
  discoverEpoch,
  retireForRestore,
  sign,
  toHex,
  treeFromNodes,
  verify,
  type Hex,
  type Ledger,
  type Tree,
} from "../src/index.js";
import { type WotsKat, loadKat } from "./helpers.js";

const kat = loadKat<WotsKat>("wots.json");
const T0 = kat.trees[0]!; // M0, 4663, epoch 0
const T1 = kat.trees[1]!; // M0, 4663, epoch 1
const d = (n: number): Hex => toHex(new Uint8Array(32).fill(n));
const never = () => false;

let tree: Tree;
beforeAll(() => {
  tree = buildTree({ skSeed: T0.skSeed, pubSeed: T0.pubSeed });
  expect(tree.root).toBe(T0.root);
});

function ledgers(): [string, () => Ledger][] {
  let n = 0;
  return [
    ["MemoryLedger", () => new MemoryLedger()],
    [
      "IndexedDbLedger",
      () => new IndexedDbLedger({ factory: new IDBFactory(), dbName: `t${n++}` }),
    ],
  ];
}

for (const [name, make] of ledgers()) {
  describe(`createSigner with ${name}`, () => {
    it("signs, records the entry before returning, and the signature verifies", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger, now: () => 1234 });
      const sig = await s.signLeaf(5, d(1));
      expect(verify(d(1), tree.root, 5, sig)).toBe(true);
      expect(sig).toBe(sign(tree, T0.skSeed, 5, d(1)));
      expect(await ledger.get(tree.root, 5)).toEqual({
        root: tree.root,
        leaf: 5,
        digest: d(1),
        signedAt: 1234,
      });
    });

    it("same digest → identical signature; different digest → LeafAlreadySignedError", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger });
      const a = await s.signLeaf(7, d(2));
      expect(await s.signLeaf(7, d(2))).toBe(a);
      await expect(s.signLeaf(7, d(3))).rejects.toBeInstanceOf(LeafAlreadySignedError);
      // a second signer on the same ledger (another tab) is refused too
      const s2 = createSigner({ tree, skSeed: T0.skSeed, ledger });
      await expect(s2.signLeaf(7, d(3))).rejects.toBeInstanceOf(LeafAlreadySignedError);
      expect((await ledger.get(tree.root, 7))!.digest).toBe(d(2));
    });

    it("concurrent different digests on one leaf: exactly one succeeds", async () => {
      const ledger = make();
      const s1 = createSigner({ tree, skSeed: T0.skSeed, ledger });
      const s2 = createSigner({ tree, skSeed: T0.skSeed, ledger });
      const results = await Promise.allSettled([
        s1.signLeaf(9, d(4)),
        s2.signLeaf(9, d(5)),
        s1.signLeaf(9, d(6)),
      ]);
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
      for (const r of results) {
        if (r.status === "rejected") expect(r.reason).toBeInstanceOf(LeafAlreadySignedError);
      }
    });

    it("wrong skSeed: throws and writes nothing", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T1.skSeed, ledger });
      await expect(s.signLeaf(3, d(1))).rejects.toThrow(/does not belong/);
      expect(await ledger.get(tree.root, 3)).toBeUndefined();
    });

    it("next leaf = lowest unused on chain and absent from the ledger", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger });
      const onChain = new Set([0, 1, 3]);
      const used = (l: number) => onChain.has(l);
      expect(await s.nextLeaf(used)).toBe(2);
      await s.signLeaf(2, d(8));
      expect(await s.nextLeaf(used)).toBe(4);
      const { leaf, sig } = await s.signNext(d(9), async (l) => used(l));
      expect(leaf).toBe(4);
      expect(verify(d(9), tree.root, 4, sig)).toBe(true);
      expect(await s.nextLeaf(used)).toBe(5);
      await expect(s.nextLeaf(() => true)).rejects.toBeInstanceOf(TreeExhaustedError);
    });

    it("restore rule retires every leaf ≤ highestUsedOnChain + 16", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger });
      await s.signLeaf(20, d(1)); // existing entries are kept
      expect(await s.retireForRestore(10)).toBe(26); // 0..26 minus leaf 20
      const e20 = await ledger.get(tree.root, 20);
      expect(e20!.digest).toBe(d(1));
      expect((await ledger.get(tree.root, 26))!.retired).toBe(true);
      expect(await ledger.get(tree.root, 27)).toBeUndefined();
      await expect(s.signLeaf(26, d(1))).rejects.toBeInstanceOf(LeafRetiredError);
      await expect(s.signLeaf(0, d(1))).rejects.toBeInstanceOf(LeafAlreadySignedError);
      expect(await s.signLeaf(20, d(1))).toBe(sign(tree, T0.skSeed, 20, d(1)));
      expect(await s.nextLeaf(never)).toBe(27);
      // nothing used on chain → leaves 0..15
      const l2 = make();
      expect(await retireForRestore(l2, tree.root, null)).toBe(16);
      expect(await l2.get(tree.root, 15)).toBeDefined();
      expect(await l2.get(tree.root, 16)).toBeUndefined();
      // clamps at 1023
      const l3 = make();
      expect(await retireForRestore(l3, tree.root, 1020)).toBe(1024);
    });

    it("broadcast tray: unconfirmed entries and tx hash", async () => {
      const ledger = make();
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger });
      await s.signLeaf(0, d(1));
      await s.signLeaf(1, d(2));
      const tx = toHex(new Uint8Array(32).fill(0xaa));
      await s.markBroadcast(1, tx);
      expect((await ledger.get(tree.root, 1))!.txHash).toBe(tx);
      const pending = await s.unconfirmed((l) => l === 0);
      expect(pending.map((e) => e.leaf)).toEqual([1]);
      await expect(s.markBroadcast(2, tx)).rejects.toThrow();
    });

    it("rejects out-of-range leaves and bad digests", async () => {
      const s = createSigner({ tree, skSeed: T0.skSeed, ledger: make() });
      await expect(s.signLeaf(1024, d(1))).rejects.toThrow(RangeError);
      await expect(s.signLeaf(-1, d(1))).rejects.toThrow(RangeError);
      await expect(s.signLeaf(1, "0x1234")).rejects.toThrow();
    });
  });
}

describe("IndexedDbLedger persistence", () => {
  it("entries survive reopening the database", async () => {
    const factory = new IDBFactory();
    const a = new IndexedDbLedger({ factory, dbName: "persist" });
    expect(await a.claim({ root: T0.root, leaf: 3, digest: d(1), signedAt: 1 })).toBeUndefined();
    await a.close();
    const b = new IndexedDbLedger({ factory, dbName: "persist" });
    expect(await b.claim({ root: T0.root, leaf: 3, digest: d(2), signedAt: 2 })).toEqual({
      root: T0.root,
      leaf: 3,
      digest: d(1),
      signedAt: 1,
    });
    expect((await b.list(T0.root)).length).toBe(1);
  });
});

describe("treeFromNodes (persisted tree)", () => {
  it("restores an identical tree and detects tampering", () => {
    const t = treeFromNodes(tree.pubSeed, tree.nodes, T0.root);
    expect(t.root).toBe(tree.root);
    expect(t.merkleRoot).toBe(tree.merkleRoot);
    const bad = tree.nodes.slice();
    bad[32 * 700] = bad[32 * 700]! ^ 1;
    expect(() => treeFromNodes(tree.pubSeed, bad)).toThrow(/inconsistent/);
    expect(() => treeFromNodes(tree.pubSeed, tree.nodes, T1.root)).toThrow(/expected root/);
  });
});

describe("epoch discovery (restore)", () => {
  it("finds the epoch whose root equals the on-chain root", async () => {
    const tried: number[] = [];
    const r = await discoverEpoch({
      master: T0.master,
      chainId: T0.chainId,
      vault: T0.vault,
      onChainRoot: T1.root,
      onEpoch: (e) => tried.push(e),
    });
    expect(r).not.toBeNull();
    expect(r!.epoch).toBe(1);
    expect(r!.tree.root).toBe(T1.root);
    expect(r!.seeds).toEqual(deriveSeeds(T0.master, 4663, T0.vault, 1));
    expect(tried).toEqual([0, 1]);
  });
  it("returns null when no epoch matches; default range is 0..255", async () => {
    const tried: number[] = [];
    const fakeBuild = (seeds: { pubSeed: Hex }) =>
      ({
        root: seeds.pubSeed,
        merkleRoot: seeds.pubSeed,
        pubSeed: seeds.pubSeed,
        nodes: new Uint8Array(),
      }) as Tree;
    const r = await discoverEpoch({
      master: T0.master,
      chainId: T0.chainId,
      vault: T0.vault,
      onChainRoot: T0.root,
      build: fakeBuild,
      onEpoch: (e) => tried.push(e),
    });
    expect(r).toBeNull();
    expect(tried.length).toBe(256);
    expect(tried[255]).toBe(255);
    await expect(
      discoverEpoch({
        master: T0.master,
        chainId: 1,
        vault: T0.vault,
        onChainRoot: T0.root,
        maxEpoch: 256,
      }),
    ).rejects.toThrow(RangeError);
  });
});
