import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { dualRead } from "@/lib/dualRead";
import { DigestCheckError, agreedDigest, chainDigest, localDigest, type DigestRequest } from "@/lib/vault/digests";
import { fakeSource, loadKat } from "./helpers";

type Row = Record<string, string | number>;
const kat = loadKat<{ withdraw: Row[]; rotate: Row[]; cancel: Row[] }>("digests.json");
const A = (x: unknown) => x as Address;
const X = (x: unknown) => x as Hex;

const withdrawReq = (r: Row): DigestRequest => ({
  kind: "withdraw",
  chainId: Number(r.chainId),
  vault: A(r.vault),
  account: A(r.account),
  root: X(r.root),
  token: A(r.token),
  to: A(r.to),
  amount: BigInt(r.amount!),
  leaf: Number(r.leaf),
});
const rotateReq = (r: Row): DigestRequest => ({ kind: "rotate", chainId: Number(r.chainId), vault: A(r.vault), account: A(r.account), oldRoot: X(r.oldRoot), newRoot: X(r.newRoot) });
const cancelReq = (r: Row): DigestRequest => ({ kind: "cancel", chainId: Number(r.chainId), vault: A(r.vault), account: A(r.account), root: X(r.root), nonce: BigInt(r.exitNonce!) });

describe("vault digests are byte-equal to kat/digests.json (Q6)", () => {
  it("has rows for every action", () => {
    expect(kat.withdraw.length).toBeGreaterThan(0);
    expect(kat.rotate.length).toBeGreaterThan(0);
    expect(kat.cancel.length).toBeGreaterThan(0);
  });
  for (const [name, rows, req] of [
    ["withdraw", kat.withdraw, withdrawReq],
    ["rotate", kat.rotate, rotateReq],
    ["cancel", kat.cancel, cancelReq],
  ] as const) {
    rows.forEach((r, i) =>
      it(`${name} #${i}`, () => {
        expect(localDigest(req(r))).toBe(String(r.digest).toLowerCase());
      }),
    );
  }
});

describe("chainDigest calls the vault's own view", () => {
  it("passes the right function and arguments", async () => {
    const calls: { functionName: string; args: unknown[]; blockNumber: bigint }[] = [];
    const client = {
      readContract: async (p: { functionName: string; args: unknown[]; blockNumber: bigint }) => {
        calls.push(p);
        return "0xab" as Hex;
      },
      getBlock: async () => ({ timestamp: 0n }),
    };
    const w = withdrawReq(kat.withdraw[0]!);
    await chainDigest(client as never, w, 7n);
    await chainDigest(client as never, rotateReq(kat.rotate[0]!), 7n);
    await chainDigest(client as never, cancelReq(kat.cancel[0]!), 7n);
    expect(calls.map((c) => c.functionName)).toEqual(["withdrawDigest", "rotateDigest", "cancelDigest"]);
    expect(calls[0]!.args).toEqual([w.kind === "withdraw" && w.account, w.kind === "withdraw" && w.token, w.kind === "withdraw" && w.to, 10n ** 18n, 0]);
    expect(calls[2]!.args[1]).toBe(1n);
    expect(calls.every((c) => c.blockNumber === 7n)).toBe(true);
  });
});

describe("agreedDigest", () => {
  const row = kat.withdraw[0]!;
  const local = localDigest(withdrawReq(row));
  const src = (label: string, value: Hex) => fakeSource(label, 10n, { readContract: async () => value });

  it("returns the digest when both RPCs agree and match the local computation", async () => {
    const r = await dualRead(async () => local, [src("a", local), src("b", local)]);
    expect(agreedDigest(local, r)).toBe(local);
    expect(agreedDigest(local.toUpperCase().replace("0X", "0x") as Hex, r)).toBe(local);
  });
  it("refuses a single source", async () => {
    const r = await dualRead(async () => local, [src("a", local)]);
    expect(() => agreedDigest(local, r)).toThrow(DigestCheckError);
    try {
      agreedDigest(local, r);
    } catch (e) {
      expect((e as DigestCheckError).problem).toBe("reads");
    }
  });
  it("refuses when the RPCs disagree", async () => {
    let n = 0;
    const r = await dualRead(async () => (n++ === 0 ? local : (`0x${"0".repeat(64)}` as Hex)), [src("a", local), src("b", local)]);
    expect(r.status).toBe("disagree");
    expect(() => agreedDigest(local, r)).toThrow(/disagree/);
  });
  it("refuses a vault digest that differs from the local one", async () => {
    const other = `0x${"1".repeat(64)}` as Hex;
    const r = await dualRead(async () => other, [src("a", other), src("b", other)]);
    try {
      agreedDigest(local, r);
      expect.unreachable();
    } catch (e) {
      expect((e as DigestCheckError).problem).toBe("mismatch");
    }
  });
});
