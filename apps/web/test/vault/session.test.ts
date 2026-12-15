import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { buildTree, mnemonic, type Seeds } from "@sablehood/wots";
import { decryptMaster, deriveKey, encryptMaster, findEpoch, masterFromMnemonic, wipe } from "@/lib/vault/session";

const ctx = { chainId: 46630, vault: "0x00000000000000000000000000000000000000c1" as Address, account: "0x1111111111111111111111111111111111111111" as Address };
const build = async (s: Seeds) => buildTree(s);
const phrase = mnemonic.fromEntropy(new Uint8Array(32).fill(7));

describe("session", () => {
  it("turns the phrase into the 32-byte master secret and refuses bad phrases", () => {
    expect(masterFromMnemonic(phrase)).toEqual(new Uint8Array(32).fill(7));
    expect(() => masterFromMnemonic("abandon abandon")).toThrow();
  });

  it("encrypts and decrypts the master secret bound to the account", async () => {
    const m = new Uint8Array(32).fill(9);
    const b = await encryptMaster(m, "correct horse battery", ctx, { N: 1 << 10 });
    expect(b.account).toBe(ctx.account);
    expect(b.chainId).toBe(46630);
    expect(await decryptMaster(b, "correct horse battery")).toEqual(new Uint8Array(32).fill(9));
    await expect(decryptMaster(b, "wrong")).rejects.toThrow();
  });

  it("derives the epoch tree and finds the epoch of an on-chain root", async () => {
    const m = masterFromMnemonic(phrase);
    const e1 = await deriveKey(m, ctx, 1, build);
    expect(e1.epoch).toBe(1);
    expect(e1.tree.root).toMatch(/^0x[0-9a-f]{64}$/);
    const seen: number[] = [];
    const found = await findEpoch(m, ctx, e1.tree.root, build, { maxEpoch: 2, onEpoch: (e) => seen.push(e) });
    expect(found?.epoch).toBe(1);
    expect(seen).toEqual([0, 1]);
    expect(await findEpoch(m, ctx, `0x${"00".repeat(32)}`, build, { maxEpoch: 0 })).toBeNull();
  }, 30_000);

  it("wipes the master secret", () => {
    const k = { master: new Uint8Array(32).fill(5), epoch: 0, seeds: { skSeed: "0x", pubSeed: "0x" }, tree: {} } as never;
    wipe(k);
    expect((k as { master: Uint8Array }).master.every((b) => b === 0)).toBe(true);
    expect(() => wipe(null)).not.toThrow();
  });
});
