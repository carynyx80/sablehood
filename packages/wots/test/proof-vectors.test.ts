import { describe, expect, it } from "vitest";
import { verify } from "../src/index.js";
import { type ProofVector, loadKat } from "./helpers.js";

const { vectors } = loadKat<{ vectors: ProofVector[] }>("proof-vectors.json");

describe("kat/proof-vectors.json", () => {
  it("has exactly 28 vectors, 14 valid", () => {
    expect(vectors.length).toBe(28);
    expect(vectors.filter((v) => v.expected).length).toBe(14);
    expect(vectors.map((v) => v.no)).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
    for (const v of vectors) {
      expect(Object.keys(v).sort()).toEqual([
        "corruption",
        "digest",
        "expected",
        "leaf",
        "no",
        "root",
        "sig",
      ]);
    }
  });
  for (const v of vectors) {
    it(`#${v.no} ${v.corruption} → ${v.expected}`, () => {
      expect(verify(v.digest, v.root, v.leaf, v.sig)).toBe(v.expected);
    });
  }
});
