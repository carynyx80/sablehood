import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { describe, expect, it } from "vitest";
import {
  ADRS_TYPE,
  H,
  LEAVES,
  LEN,
  NODE_COUNT,
  OFF_AUTH,
  SIG_BYTES,
  TAGS,
  TREE_HASH_COUNT,
  adrs,
  adrsBigInt,
  checksum,
  ctxBytes,
  digits,
  levelStart,
  nodeIndex,
  toBytes,
  toHex,
  u256,
  u32,
  verify,
} from "../src/index.js";
import { type WotsKat, KAT_DIR, loadKat } from "./helpers.js";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("hash function", () => {
  it("is Keccak-256 (Ethereum), not FIPS SHA3-256", () => {
    expect(toHex(H(new Uint8Array()))).toBe(
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    expect(toHex(sha3_256(new Uint8Array()))).toBe(
      "0xa7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
    );
    expect(toHex(H(utf8("abc")))).toBe(
      "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
    );
    expect(toHex(H(utf8("a"), utf8("bc")))).toBe(toHex(H(utf8("abc"))));
  });
});

describe("parameters and encoding", () => {
  it("Q5.1 parameters", () => {
    expect([LEN, LEAVES, SIG_BYTES, OFF_AUTH, NODE_COUNT]).toEqual([67, 1024, 2500, 2180, 2047]);
    expect(TREE_HASH_COUNT).toBe(1024 * 67 + 1024 * 67 * 15 + 1024 + 1023 + 1);
  });
  it("big-endian fixed-width integers", () => {
    expect(toHex(u32(0x01020304))).toBe("0x01020304");
    expect(toHex(u256(4663))).toBe("0x" + "0".repeat(60) + "1237");
    expect(() => u32(2 ** 32)).toThrow();
    expect(() => u256(-1n)).toThrow();
  });
  it("ADRS layout matches the uint256 formula", () => {
    const a = adrs({ type: 1, leaf: 2, chain: 3, step: 4, height: 5, index: 6 });
    expect(toHex(a)).toBe("0x000000010000000200000003000000040000000500000006" + "00".repeat(8));
    const f = { type: 4, leaf: 1023, chain: 66, step: 14, height: 10, index: 0xffffffff };
    expect(BigInt(toHex(adrs(f)))).toBe(adrsBigInt(f));
    expect(toHex(adrs({ type: ADRS_TYPE.ROOT }))).toBe("0x00000003" + "00".repeat(28));
    expect(() => adrs({ type: 2 ** 32 })).toThrow();
  });
  it("ctx is 56 bytes: u256 chainId ‖ vault ‖ u32 epoch", () => {
    const c = ctxBytes(46630, "0x00000000000000000000000000000000000000c1", 7);
    expect(c.length).toBe(56);
    expect(toHex(c)).toBe("0x" + "0".repeat(60) + "b626" + "00".repeat(19) + "c1" + "00000007");
  });
  it("node layout", () => {
    expect([levelStart(0), levelStart(1), levelStart(10)]).toEqual([0, 1024, 2046]);
    expect(nodeIndex(9, 1)).toBe(2045);
    expect(() => nodeIndex(10, 1)).toThrow();
  });
  it("hex parsing", () => {
    expect(() => toBytes("0xzz")).toThrow();
    expect(() => toBytes("0x123")).toThrow();
    expect(toBytes("0xABcd")).toEqual(new Uint8Array([0xab, 0xcd]));
  });
  it("crypto tags are identical to packages/config/src/crypto-tags.ts", () => {
    const src = readFileSync(
      join(KAT_DIR, "..", "packages", "config", "src", "crypto-tags.ts"),
      "utf8",
    );
    for (const [k, v] of Object.entries(TAGS)) expect(src).toContain(`${k}: "${v}"`);
  });
});

describe("Q5.5 mandatory sanity vectors", () => {
  it("m = 0x00…00 → d[0..63] = 0, C = 960, d[64..66] = 3, 12, 0", () => {
    const d = digits(new Uint8Array(32));
    expect(d.slice(0, 64)).toEqual(new Array(64).fill(0));
    expect(checksum(d)).toBe(960);
    expect(d.slice(64)).toEqual([3, 12, 0]);
  });
  it("m = 0xff…ff → d[0..63] = 15, C = 0, d[64..66] = 0, 0, 0", () => {
    const d = digits(new Uint8Array(32).fill(0xff));
    expect(d.slice(0, 64)).toEqual(new Array(64).fill(15));
    expect(checksum(d)).toBe(0);
    expect(d.slice(64)).toEqual([0, 0, 0]);
  });
  it("m = 0x0123…ef ×4 → 0..15 repeating, C = 480, d[64..66] = 1, 14, 0", () => {
    const d = digits("0x" + "0123456789abcdef".repeat(4));
    expect(d.slice(0, 64)).toEqual([
      ...Array(16).keys(),
      ...Array(16).keys(),
      ...Array(16).keys(),
      ...Array(16).keys(),
    ]);
    expect(checksum(d)).toBe(480);
    expect(d.slice(64)).toEqual([1, 14, 0]);
  });
  it("matches the sanity section of kat/wots.json", () => {
    const kat = loadKat<WotsKat>("wots.json");
    expect(kat.sanity.length).toBe(3);
    for (const s of kat.sanity) {
      expect(digits(s.digest)).toEqual(s.digits);
      expect(checksum(s.digits)).toBe(s.checksum);
    }
  });
  it("rejects digests that are not 32 bytes", () => {
    expect(() => digits(new Uint8Array(31))).toThrow();
  });
});

describe("verify never throws", () => {
  const kat = loadKat<WotsKat>("wots.json");
  const s = kat.signatures[0]!;
  it("valid baseline", () => expect(verify(s.digest, s.root, s.leaf, s.sig)).toBe(true));
  it("malformed inputs return false", () => {
    expect(verify(s.digest, s.root, s.leaf, s.sig.slice(0, -2) as `0x${string}`)).toBe(false);
    expect(verify(s.digest, s.root, s.leaf, (s.sig + "00") as `0x${string}`)).toBe(false);
    expect(verify(s.digest, s.root, s.leaf, "0x")).toBe(false);
    expect(verify(s.digest, s.root, s.leaf, "0xnothex")).toBe(false);
    expect(verify(s.digest, s.root, 1024, s.sig)).toBe(false);
    expect(verify(s.digest, s.root, -1, s.sig)).toBe(false);
    expect(verify(s.digest, s.root, 0.5, s.sig)).toBe(false);
    expect(verify("0x00", s.root, s.leaf, s.sig)).toBe(false);
    expect(verify(s.digest, "0x00", s.leaf, s.sig)).toBe(false);
    expect(verify(s.digest, s.root, s.leaf, null as unknown as Uint8Array)).toBe(false);
    expect(verify(undefined as unknown as Uint8Array, s.root, s.leaf, s.sig)).toBe(false);
  });
});
