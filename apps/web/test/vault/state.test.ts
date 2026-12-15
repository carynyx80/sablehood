import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { ZERO_ROOT, hasRoot, nonZeroBalances, readVaultSnapshot, usedLeaves } from "@/lib/vault/state";

const vault = "0x00000000000000000000000000000000000000c1" as Address;
const account = "0x1111111111111111111111111111111111111111" as Address;
const token = "0x2222222222222222222222222222222222222222" as Address;
const root = `0x${"ab".repeat(32)}` as Hex;

function client(opts: { root: Hex; tokens: Address[] }) {
  const calls: string[] = [];
  const c = {
    calls,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: 1_000n + blockNumber }),
    readContract: async ({ functionName, args, blockNumber }: { functionName: string; args?: readonly unknown[]; blockNumber: bigint }) => {
      calls.push(functionName);
      expect(blockNumber).toBe(5n);
      switch (functionName) {
        case "rootOf":
          return opts.root;
        case "closed":
          return false;
        case "exitState":
          return [1, { to: account, nonce: 3n, unlockAt: 10n, expiresAt: 20n }];
        case "exitNonce":
          return 3n;
        case "tokensOf":
          return opts.tokens;
        case "verifier":
          return "0x00000000000000000000000000000000000000aa";
        case "usedBitmap":
          return args![1] === 0n ? 0b1011n : args![1] === 3n ? 1n << 255n : 0n;
        case "usedCount":
          return 4n;
        case "balanceOf":
          return args![1] === token ? 0n : 7n;
      }
      throw new Error(functionName);
    },
  };
  return c;
}

describe("readVaultSnapshot", () => {
  it("reads every security-relevant field at one block", async () => {
    const c = client({ root, tokens: ["0x0000000000000000000000000000000000000000", token] });
    const s = await readVaultSnapshot(c as never, vault, account, 5n);
    expect(s.root).toBe(root);
    expect(s.exitState).toBe(1);
    expect(s.exit).toEqual({ to: account, nonce: 3n, unlockAt: 10n, expiresAt: 20n });
    expect(s.bitmap).toEqual([0b1011n, 0n, 0n, 1n << 255n]);
    expect(s.usedCount).toBe(4n);
    expect(s.balances).toEqual([
      { token: "0x0000000000000000000000000000000000000000", amount: 7n },
      { token, amount: 0n },
    ]);
    expect(s.blockTimestamp).toBe(1_005n);
    expect(hasRoot(s)).toBe(true);
    expect(nonZeroBalances(s)).toHaveLength(1);
    const { used, highest } = usedLeaves(s);
    expect([...used].sort((a, b) => a - b)).toEqual([0, 1, 3, 1023]);
    expect(highest).toBe(1023);
  });
  it("skips the bitmap without a root", async () => {
    const c = client({ root: ZERO_ROOT, tokens: [] });
    const s = await readVaultSnapshot(c as never, vault, account, 5n);
    expect(c.calls).not.toContain("usedBitmap");
    expect(c.calls).not.toContain("usedCount");
    expect(hasRoot(s)).toBe(false);
    expect(usedLeaves(s)).toEqual({ used: new Set(), highest: null });
  });
});
