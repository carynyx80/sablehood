import { describe, expect, it } from "vitest";
import { mnemonic, toHex } from "../src/index.js";

describe("mnemonic", () => {
  it("BIP-39 English vectors (256-bit entropy)", () => {
    expect(mnemonic.fromEntropy(new Uint8Array(32))).toBe(
      Array(23).fill("abandon").join(" ") + " art",
    );
    expect(mnemonic.fromEntropy(new Uint8Array(32).fill(0xff))).toBe(
      Array(23).fill("zoo").join(" ") + " vote",
    );
    expect(toHex(mnemonic.toEntropy(Array(23).fill("zoo").join(" ") + " vote"))).toBe(
      "0x" + "ff".repeat(32),
    );
  });
  it("generate → 24 words → entropy → same words", () => {
    const p = mnemonic.generate();
    expect(p.split(" ").length).toBe(24);
    const e = mnemonic.toEntropy(p);
    expect(e.length).toBe(32);
    expect(mnemonic.fromEntropy(e)).toBe(p);
    expect(mnemonic.generate()).not.toBe(p);
  });
  it("tolerates case and whitespace", () => {
    const p = mnemonic.fromEntropy(new Uint8Array(32).fill(7));
    expect(mnemonic.toEntropy("  " + p.toUpperCase().replace(/ /g, "   ") + "\n")).toEqual(
      new Uint8Array(32).fill(7),
    );
  });
  it("rejects bad checksum, unknown words, and 12-word phrases", () => {
    expect(() => mnemonic.toEntropy(Array(24).fill("abandon").join(" "))).toThrow();
    expect(() => mnemonic.toEntropy(Array(23).fill("abandon").join(" ") + " notaword")).toThrow();
    expect(() => mnemonic.toEntropy(Array(11).fill("abandon").join(" ") + " about")).toThrow();
    expect(() => mnemonic.fromEntropy(new Uint8Array(16))).toThrow();
  });
});
