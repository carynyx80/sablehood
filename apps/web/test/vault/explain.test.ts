import { describe, expect, it } from "vitest";
import { verify } from "@sablehood/wots";
import { PROOF_VECTORS } from "@/generated/proofVectors";
import { explainSignature } from "@/lib/vault/explain";

describe("explainSignature agrees with @sablehood/wots verify on the 28 vectors", () => {
  it("has 28 vectors, 14 valid", () => {
    expect(PROOF_VECTORS).toHaveLength(28);
    expect(PROOF_VECTORS.filter((v) => v.expected)).toHaveLength(14);
  });
  for (const v of PROOF_VECTORS)
    it(`#${v.no} ${v.corruption}`, () => {
      const x = explainSignature(v.digest, v.root, v.leaf, v.sig);
      expect(x.valid).toBe(verify(v.digest, v.root, v.leaf, v.sig));
      expect(x.valid).toBe(v.expected);
      if (v.expected) {
        expect(x.computedRoot).toBe(v.root.toLowerCase());
        expect(x.path).toHaveLength(10);
        expect(x.path[9]!.index).toBe(0);
        expect(x.digits).toHaveLength(67);
      }
    });
});

describe("malformed input never throws", () => {
  const v = PROOF_VECTORS[0]!;
  it.each([
    ["leafRange", v.digest, v.root, 1024, v.sig],
    ["leafRange", v.digest, v.root, -1, v.sig],
    ["hex", "0xzz", v.root, v.leaf, v.sig],
    ["digestLength", "0x00", v.root, v.leaf, v.sig],
    ["rootLength", v.digest, "0x00", v.leaf, v.sig],
    ["sigLength", v.digest, v.root, v.leaf, v.sig.slice(0, -2)],
    ["leafHeader", v.digest, v.root, v.leaf === 0 ? 1 : 0, v.sig],
  ] as const)("%s", (kind, d, r, l, s) => {
    const x = explainSignature(d, r, l, s);
    expect(x.valid).toBe(false);
    expect(x.malformed).toBe(kind);
  });
});
