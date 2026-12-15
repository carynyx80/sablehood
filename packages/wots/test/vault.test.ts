import { describe, expect, it } from "vitest";
import { DecryptError, SCRYPT_N, type Backup, vault } from "../src/index.js";

const M = new Uint8Array(32).map((_, i) => i + 1);
const ctx = {
  account: "0x1111111111111111111111111111111111111111",
  chainId: 4663,
  vault: "0x00000000000000000000000000000000000000c1",
} as const;
const FAST = { N: 1 << 10 }; // test-only cost; the default is 2^17

describe("vault.encrypt / vault.decrypt", () => {
  it("round trip and backup JSON format", async () => {
    const b = await vault.encrypt(M, "correct horse", ctx, FAST);
    expect(Object.keys(b).sort()).toEqual(
      ["N", "account", "chainId", "ct", "iv", "kdf", "p", "r", "salt", "v", "vault"].sort(),
    );
    expect(b.v).toBe(1);
    expect(b.kdf).toBe("scrypt");
    expect([b.N, b.r, b.p]).toEqual([1024, 8, 1]);
    expect(b.salt).toMatch(/^0x[0-9a-f]{32}$/);
    expect(b.iv).toMatch(/^0x[0-9a-f]{24}$/);
    expect(b.ct).toMatch(/^0x[0-9a-f]{96}$/); // 32 bytes + 16-byte GCM tag
    expect(b.account).toBe(ctx.account);
    expect(b.vault).toBe(ctx.vault);
    const json = JSON.parse(JSON.stringify(b)) as Backup;
    expect(await vault.decrypt(json, "correct horse")).toEqual(M);
  });
  it("fresh salt and iv every time", async () => {
    const a = await vault.encrypt(M, "pw", ctx, FAST);
    const b = await vault.encrypt(M, "pw", ctx, FAST);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });
  it("wrong password and tampering throw DecryptError", async () => {
    const b = await vault.encrypt(M, "pw", ctx, FAST);
    await expect(vault.decrypt(b, "pw2")).rejects.toBeInstanceOf(DecryptError);
    const flipped = (b.ct.slice(0, -1) + (b.ct.endsWith("0") ? "1" : "0")) as `0x${string}`;
    await expect(vault.decrypt({ ...b, ct: flipped }, "pw")).rejects.toBeInstanceOf(DecryptError);
  });
  it("rejects unsupported formats and hostile parameters", async () => {
    const b = await vault.encrypt(M, "pw", ctx, FAST);
    await expect(vault.decrypt({ ...b, v: 2 as 1 }, "pw")).rejects.toThrow();
    await expect(vault.decrypt({ ...b, N: 1 << 21 }, "pw")).rejects.toThrow();
    await expect(vault.decrypt({ ...b, N: 1000 }, "pw")).rejects.toThrow();
    await expect(vault.encrypt(M, "", ctx, FAST)).rejects.toThrow();
  });
  it("default cost is scrypt N=2^17, r=8, p=1", async () => {
    expect(SCRYPT_N).toBe(131072);
    const t0 = performance.now();
    const b = await vault.encrypt(M, "pw", ctx);
    const ms = performance.now() - t0;
    expect([b.N, b.r, b.p]).toEqual([131072, 8, 1]);
    expect(await vault.decrypt(b, "pw")).toEqual(M);
    console.log(`scrypt N=2^17 encrypt took ${ms.toFixed(0)} ms`);
  });
});
