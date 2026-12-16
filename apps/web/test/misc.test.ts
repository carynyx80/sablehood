import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { brand } from "@/config";
import { contrastRatio, hexToRgb } from "@/lib/contrast";
import { formatHeaderTime, GENESIS_HASH, GENESIS_HEADER_HEX, parseHeader } from "@/lib/btcHeader";
import { normalizeDeployment, withStage3 } from "@/lib/deployments";
import { canSign, dualRead, stableKey, type ReadSource } from "@/lib/dualRead";
import { isDelegationCode, normalizeScanInput, verdictFrom } from "@/lib/scan";

const t = brand.theme;

describe("palette contrast (WCAG 2.x; DESIGN.md section 2)", () => {
  // Text colours on every ground they can meet: AA body text, 4.5:1.
  const texts = ["bone", "lichen", "gild", "frost", "rise", "ember", "lamp"] as const;
  const surfaces = ["sable", "moss", "peat"] as const;
  for (const fg of texts)
    for (const bg of surfaces)
      it(`${fg} on ${bg}`, () => {
        expect(contrastRatio(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
      });

  // Ink on the filled grounds: lime fields and primary buttons, the bone button, state fills and badges.
  for (const bg of ["gild", "bone", "rise", "ember", "lamp", "frost"] as const)
    it(`ink on ${bg}`, () => {
      expect(contrastRatio(t.ink, t[bg])).toBeGreaterThanOrEqual(4.5);
    });
  it("bark on gild (source lines on lime)", () => {
    expect(contrastRatio(t.bark, t.gild)).toBeGreaterThanOrEqual(4.5);
  });

  // Control borders need 3:1 against the grounds they sit on (non-text contrast).
  for (const bg of ["sable", "moss"] as const)
    it(`rule on ${bg} (control borders)`, () => {
      expect(contrastRatio(t.rule, t[bg])).toBeGreaterThanOrEqual(3);
    });

  // The figures DESIGN.md states for its pairs, so the table and the tokens cannot drift apart.
  it("matches the ratios DESIGN.md states", () => {
    const stated: [keyof typeof t, keyof typeof t, number][] = [
      ["bone", "sable", 16.82],
      ["lichen", "sable", 7.5],
      ["ink", "gild", 16.7],
      ["bark", "gild", 8.22],
      ["rule", "sable", 3.67],
      ["rule", "moss", 3.4],
      ["seam", "sable", 1.51],
    ];
    for (const [fg, bg, ratio] of stated) expect(contrastRatio(t[fg] as string, t[bg] as string), `${fg} on ${bg}`).toBeCloseTo(ratio, 1);
  });

  it("computes known reference ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(hexToRgb("#abc")).toEqual([0xaa, 0xbb, 0xcc]);
  });

  it("globals.css mirrors the palette in brand.ts", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    const names = ["sable", "moss", "peat", "seam", "rule", "bone", "lichen", "gild", "ink", "bark", "rise", "ember", "lamp", "frost"] as const;
    for (const name of names) {
      const m = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
      expect(m?.[1]?.toLowerCase(), name).toBe(t[name].toLowerCase());
    }
  });
});

describe("Bitcoin header example", () => {
  it("is the real genesis header: double SHA-256 matches the published hash", () => {
    const bytes = Buffer.from(GENESIS_HEADER_HEX, "hex");
    expect(bytes).toHaveLength(80);
    const h1 = createHash("sha256").update(bytes).digest();
    const h2 = createHash("sha256").update(h1).digest();
    expect(Buffer.from(h2).reverse().toString("hex")).toBe(GENESIS_HASH);
  });

  it("parses fields in display order", () => {
    const f = parseHeader(GENESIS_HEADER_HEX);
    expect(f.version).toBe(1);
    expect(f.prevHash).toBe("0".repeat(64));
    expect(f.merkleRoot).toBe("4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b");
    expect(f.time).toBe(1231006505);
    expect(f.bits).toBe("1d00ffff");
    expect(f.nonce).toBe(2083236893);
    expect(formatHeaderTime(f.time)).toBe("2009-01-03 18:15:05 UTC");
    expect(() => parseHeader("00")).toThrow();
  });
});

describe("deployments", () => {
  const a = "0x" + "12".repeat(20);
  it("accepts both supported file shapes", () => {
    expect(normalizeDeployment(4663, { addresses: { SableVault: a } })?.contracts.SableVault?.address).toBe(a);
    const d = normalizeDeployment(4663, {
      gitCommit: "abc",
      contracts: { SableVault: { address: a, txHash: "0x01", block: 12 }, SableKeys: a },
    });
    expect(d?.commit).toBe("abc");
    expect(d?.contracts.SableVault).toMatchObject({ address: a, txHash: "0x01", block: "12" });
    expect(d?.contracts.SableKeys?.address).toBe(a);
  });
  it("folds the stage-3 record in: perps contracts, cbBTC collateral and governor calls", () => {
    const cb = "0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4";
    const rc = "0x6800F991514BFF21947Bf7B519dE7E9b38F95D2B";
    const base = normalizeDeployment(4663, { contracts: { SableGovernor: { address: a, block: 5 } } });
    const stage3 = {
      chainId: 4663,
      scriptBlock: 900,
      contracts: { SablePerps: "0x85aE939f384719E60467B70cd8Aa851f288a896A", SableRiskConfig: rc },
      params: { sats: cb, externalCollateral: true },
      marketsListed: false,
      governorCalls: [{ target: rc, data: "0x91c25bbc00" }, JSON.stringify({ target: rc, data: "0x8344541b0000" })],
    };
    const d = withStage3(4663, base, {}, stage3)!;
    expect(d.contracts.SableGovernor?.block).toBe("5");
    expect(d.contracts.SablePerps).toMatchObject({ address: "0x85aE939f384719E60467B70cd8Aa851f288a896A", block: "900" });
    expect(d.perps).toEqual({
      collateral: cb,
      marketsListed: false,
      governorCalls: [
        { target: rc, data: "0x91c25bbc00" },
        { target: rc, data: "0x8344541b0000" },
      ],
    });
    // the merged file wins for addresses it already has, and its calls win over the record's
    const merged = { governorCalls: [{ target: rc, data: "0x8344541b0000" }] };
    const d2 = withStage3(4663, normalizeDeployment(4663, { contracts: { SablePerps: { address: a, block: 7 } } }), merged, stage3)!;
    expect(d2.contracts.SablePerps).toMatchObject({ address: a, block: "7" });
    expect(d2.perps?.governorCalls).toHaveLength(1);
    // no record: nothing added
    expect(withStage3(4663, base, {}, undefined)).toEqual(base);
    // a record for another chain is ignored
    expect(withStage3(4663, base, {}, { ...stage3, chainId: 1 })).toEqual(base);
  });
  it("treats empty or malformed files as not deployed", () => {
    expect(normalizeDeployment(4663, {})).toBeNull();
    expect(normalizeDeployment(4663, { addresses: { SableVault: "0x12" } })).toBeNull();
    expect(normalizeDeployment(4663, "nope")).toBeNull();
  });
});

describe("exposure scan", () => {
  const delegation = "0xef0100" + "ab".repeat(20);
  it("normalises addresses", () => {
    expect(normalizeScanInput("  0x" + "ab".repeat(20))).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(normalizeScanInput("0x123")).toBeNull();
    expect(normalizeScanInput("hello")).toBeNull();
  });
  it("gives categorical verdicts only", () => {
    expect(verdictFrom({ nonce: 0n, code: undefined })).toEqual({ kind: "not-seen" });
    expect(verdictFrom({ nonce: 0n, code: "0x" })).toEqual({ kind: "not-seen" });
    expect(verdictFrom({ nonce: 3n, code: undefined })).toEqual({ kind: "exposed", txCount: 3n });
    expect(verdictFrom({ nonce: 1n, code: "0x6080" })).toEqual({ kind: "contract" });
    expect(verdictFrom({ nonce: 2n, code: delegation as `0x${string}` })).toEqual({ kind: "delegated", txCount: 2n });
    expect(isDelegationCode(delegation)).toBe(true);
    expect(isDelegationCode("0xef01")).toBe(false);
  });
});

describe("dual RPC reads", () => {
  const src = (label: string, head: bigint | Error, value: (block: bigint) => unknown): ReadSource & { value: typeof value } => ({
    label,
    url: `https://${label}.example`,
    client: { getBlockNumber: async () => (head instanceof Error ? Promise.reject(head) : head) },
    value,
  });
  const read = async (s: ReturnType<typeof src>, block: bigint) => {
    const v = s.value(block);
    if (v instanceof Error) throw v;
    return v;
  };

  it("reads both sources at the lower head and agrees", async () => {
    const seen: bigint[] = [];
    const r = await dualRead(
      async (s, b) => {
        seen.push(b);
        return read(s, b);
      },
      [src("a", 105n, () => ({ n: 1n, h: "0xAB" })), src("b", 100n, () => ({ h: "0xab", n: 1n }))],
    );
    expect(seen).toEqual([100n, 100n]);
    expect(r.status).toBe("agree");
    expect(canSign(r)).toBe(true);
  });

  it("reports disagreement and blocks signing", async () => {
    const r = await dualRead(read, [src("a", 1n, () => 1n), src("b", 1n, () => 2n)]);
    expect(r.status).toBe("disagree");
    expect(canSign(r)).toBe(false);
  });

  it("falls back to a single source, never treated as verified", async () => {
    const r = await dualRead(read, [src("a", 1n, () => 1n), src("b", new Error("down"), () => 1n)]);
    expect(r.status).toBe("single");
    expect(canSign(r)).toBe(false);
    if (r.status === "single") expect(r.failed).toEqual([{ label: "b", error: "down" }]);
  });

  it("is unavailable when nothing answers", async () => {
    const r = await dualRead(read, [src("a", new Error("x"), () => 1n), src("b", 1n, () => new Error("y"))]);
    expect(r.status).toBe("unavailable");
  });

  it("compares values stably", () => {
    expect(stableKey({ b: 1n, a: "0xAB" })).toBe(stableKey({ a: "0xab", b: 1n }));
    expect(stableKey([1n, 2n])).not.toBe(stableKey([2n, 1n]));
  });
});
