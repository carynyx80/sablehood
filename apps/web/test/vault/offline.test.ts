import { describe, expect, it } from "vitest";
import { PROOF_VECTORS } from "@/generated/proofVectors";
import { buildExport, checkExport, exportFileName, parseAddress, parseChainId, parseDigest, parseEpoch, parseLeaf } from "@/lib/vault/offline";

describe("offline input parsers", () => {
  it("digest", () => {
    expect(parseDigest(`0x${"AB".repeat(32)}`)).toBe(`0x${"ab".repeat(32)}`);
    expect(parseDigest(`${"ab".repeat(16)} ${"cd".repeat(16)}`)).toBe(`0x${"ab".repeat(16)}${"cd".repeat(16)}`);
    expect(parseDigest("0x1234")).toBeNull();
    expect(parseDigest(`0x${"zz".repeat(32)}`)).toBeNull();
  });
  it("address, epoch, leaf, chain id", () => {
    expect(parseAddress(" 0x00000000000000000000000000000000000000C1 ")).toBe("0x00000000000000000000000000000000000000c1");
    expect(parseAddress("0x12")).toBeNull();
    expect(parseEpoch("0")).toBe(0);
    expect(parseEpoch("255")).toBe(255);
    expect(parseEpoch("256")).toBeNull();
    expect(parseEpoch("-1")).toBeNull();
    expect(parseLeaf("1023")).toBe(1023);
    expect(parseLeaf("1024")).toBeNull();
    expect(parseLeaf("1.5")).toBeNull();
    expect(parseChainId("46630")).toBe(46630);
    expect(parseChainId("0")).toBeNull();
    expect(parseChainId("abc")).toBeNull();
  });
});

describe("signature export", () => {
  const v = PROOF_VECTORS.find((x) => x.expected)!;
  const x = buildExport({ chainId: 4663, contract: "0x00000000000000000000000000000000000000c1", epoch: 0, root: v.root, leaf: v.leaf, digest: v.digest, sig: v.sig });
  it("carries public values only and verifies when read back", () => {
    expect(Object.keys(x).sort()).toEqual(["chainId", "contract", "digest", "epoch", "leaf", "root", "scheme", "sig", "v"]);
    expect(checkExport(JSON.stringify(x))).toEqual(x);
  });
  it("rejects a tampered or malformed export", () => {
    const bad = PROOF_VECTORS.find((y) => !y.expected)!;
    expect(checkExport(JSON.stringify({ ...x, sig: bad.sig, digest: bad.digest, root: bad.root, leaf: bad.leaf }))).toBeNull();
    expect(checkExport("{")).toBeNull();
    expect(checkExport(JSON.stringify({ ...x, v: 2 }))).toBeNull();
    expect(() => buildExport({ ...x, sig: "0x00" })).toThrow();
  });
  it("names the file from chain, leaf and digest", () => {
    expect(exportFileName(x)).toBe(`wots-signature-4663-leaf${v.leaf}-${v.digest.slice(2, 10)}.json`);
  });
});
