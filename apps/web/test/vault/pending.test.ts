import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { listSigned, markSent, recordSigned, unconfirmed, type SignedTx } from "@/lib/vault/pending";
import { MemStore } from "./helpers";

const root = `0x${"AA".repeat(32)}` as Hex;
const tx = (leaf: number, data = "0x01"): SignedTx => ({
  root,
  leaf,
  action: "withdraw",
  digest: `0x${"11".repeat(32)}`,
  to: "0x00000000000000000000000000000000000000c1",
  data: data as Hex,
  value: "0",
  createdAt: 1,
});

describe("signed, not confirmed", () => {
  it("records once per (root, leaf) and keeps the first transaction", () => {
    const s = new MemStore();
    recordSigned(s, "a", tx(3));
    expect(recordSigned(s, "a", tx(3, "0x02")).data).toBe("0x01");
    expect(listSigned(s, "a")).toHaveLength(1);
    expect(listSigned(s, "a")[0]!.root).toBe(root.toLowerCase());
    expect(listSigned(s, "b")).toEqual([]);
  });
  it("marks the broadcast hash", () => {
    const s = new MemStore();
    recordSigned(s, "a", tx(3));
    markSent(s, "a", root, 3, "0xfeed");
    expect(listSigned(s, "a")[0]!.txHash).toBe("0xfeed");
  });
  it("drops entries whose leaf landed and keeps the rest", () => {
    const s = new MemStore();
    recordSigned(s, "a", tx(1));
    recordSigned(s, "a", tx(2));
    const open = unconfirmed(s, "a", (_r, l) => l === 1);
    expect(open.map((t) => t.leaf)).toEqual([2]);
    expect(listSigned(s, "a").map((t) => t.leaf)).toEqual([2]);
  });
  it("ignores damaged storage", () => {
    const s = new MemStore();
    s.setItem("vault:signed:a", "{");
    expect(listSigned(s, "a")).toEqual([]);
    s.setItem("vault:signed:a", JSON.stringify([{ leaf: "x" }, { ...tx(4) }]));
    expect(listSigned(s, "a").map((t) => t.leaf)).toEqual([4]);
  });
});
