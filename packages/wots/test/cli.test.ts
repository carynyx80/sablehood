import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeAbiParameters, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { verify } from "../src/index.js";
import { type WotsKat, loadKat } from "./helpers.js";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(pkg, "bin", "sign.mjs");
const kat = loadKat<WotsKat>("wots.json");

describe("bin/sign.mjs (Foundry vm.ffi helper)", () => {
  it("requires the built dist", () => {
    expect(existsSync(join(pkg, "dist", "index.js"))).toBe(true);
  });
  it("prints abi.encode(bytes32 root, bytes sig) matching the KAT (cold and cached)", () => {
    const t = kat.trees[2]!;
    const s = kat.signatures.find(
      (x) => x.tree === 2 && x.leaf === 1022 && x.digestName === "keccak",
    )!;
    for (let run = 0; run < 2; run++) {
      const out = execFileSync(process.execPath, [
        bin,
        t.master,
        String(t.chainId),
        t.vault,
        String(t.epoch),
        String(s.leaf),
        s.digest,
      ]).toString();
      expect(out).toMatch(/^0x[0-9a-f]+$/);
      const [root, sig] = decodeAbiParameters([{ type: "bytes32" }, { type: "bytes" }], out as Hex);
      expect(root).toBe(t.root);
      expect(sig).toBe(s.sig);
      expect(verify(s.digest, root, s.leaf, sig)).toBe(true);
    }
  });
  it("rejects bad arguments with a non-zero exit", () => {
    expect(() => execFileSync(process.execPath, [bin, "0x00"], { stdio: "pipe" })).toThrow();
    const t = kat.trees[0]!;
    expect(() =>
      execFileSync(
        process.execPath,
        [bin, t.master, "4663", t.vault, "0", "1024", "0x" + "00".repeat(32)],
        {
          stdio: "pipe",
        },
      ),
    ).toThrow();
  });
});
