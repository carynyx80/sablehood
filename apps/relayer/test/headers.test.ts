import { describe, expect, it } from "vitest";
import { bytesToHex, concatBytes, sha256d, u32LE } from "@sablehood/btc";
import { planHeaderBatch, type ObservedHeader } from "../src/headers";

// regtest-difficulty headers (synthetic, test-only): only linkage and hashing matter for the planner
function chain(n: number, salt = 0, parent: Uint8Array = new Uint8Array(32)): ObservedHeader[] {
  const out: ObservedHeader[] = [];
  let prev: Uint8Array = parent;
  for (let i = 0; i < n; i++) {
    const raw = concatBytes(u32LE(2), prev, new Uint8Array(32).fill(salt), u32LE(1_700_000_000 + i), u32LE(0x207fffff), u32LE(i));
    const hash = sha256d(raw);
    out.push({ height: i, hash: `0x${bytesToHex(hash)}`, headerHex: `0x${bytesToHex(raw)}`, prevHash: `0x${bytesToHex(prev)}`, agreed: true });
    prev = hash;
  }
  return out;
}

describe("header batch planning", () => {
  const known = (hs: ObservedHeader[]) => async (h: string) => hs.some((x) => x.hash === h);

  it("extends the relay tip with agreed contiguous headers, capped", async () => {
    const c = chain(30);
    const p = await planHeaderBatch({ relayTipHeight: 10, relayTipHash: c[10]!.hash, observed: c, isKnown: known(c.slice(0, 11)), maxBatch: 5 });
    expect(p.from).toBe(10);
    expect(p.headers.map((h) => h.height)).toEqual([11, 12, 13, 14, 15]);
  });

  it("stops at a header the two sources disagree on", async () => {
    const c = chain(20);
    c[13]!.agreed = false;
    const p = await planHeaderBatch({ relayTipHeight: 10, relayTipHash: c[10]!.hash, observed: c, isKnown: known(c), maxBatch: 50 });
    expect(p.headers.map((h) => h.height)).toEqual([11, 12]);
    expect(p.reason).toMatch(/disagree/);
  });

  it("after a Bitcoin reorg, rebuilds from the highest header the relay knows", async () => {
    const old = chain(15);
    const fork = chain(8, 7, Uint8Array.from(Buffer.from(old[9]!.hash.slice(2), "hex"))).map((h, i) => ({ ...h, height: 10 + i }));
    const observed = [...old.slice(0, 10), ...fork];
    const p = await planHeaderBatch({ relayTipHeight: 14, relayTipHash: old[14]!.hash, observed, isKnown: known(old), maxBatch: 50 });
    expect(p.from).toBe(9);
    expect(p.headers[0]!.hash).toBe(fork[0]!.hash);
    expect(p.headers).toHaveLength(8);
  });

  it("refuses tampered headers", async () => {
    const c = chain(15);
    const hx = c[12]!.headerHex;
    c[12] = { ...c[12]!, headerHex: hx.slice(0, 100) + (hx[100] === "a" ? "b" : "a") + hx.slice(101) };
    const p = await planHeaderBatch({ relayTipHeight: 10, relayTipHash: c[10]!.hash, observed: c, isKnown: known(c), maxBatch: 50 });
    expect(p.headers.map((h) => h.height)).toEqual([11]);
    expect(p.reason).toMatch(/inconsistent/);
  });
});
