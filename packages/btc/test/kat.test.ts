import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blockWork,
  bytesToHex,
  checkPow,
  classifyScript,
  decodeCompact,
  encodeCompact,
  hexToBytes,
  isWithdrawalScript,
  medianTimePast,
  merkleProof,
  merkleRoot,
  merkleVerify,
  parseHeader,
  parseTx,
  readVarint,
  retarget,
  retargetClamp,
  sha256,
  sha256d,
  sortedMultiScript,
  stripWitness,
  targetFromBits,
  toDisplay,
  validateChain,
} from "../src/index.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const KAT: any = JSON.parse(readFileSync(new URL("../../../kat/btc.json", import.meta.url), "utf8"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = (x: any): any[] => x;
const b = hexToBytes;
const big = (s: string) => BigInt(s);

function splitHeaders(hex: string): Uint8Array[] {
  const all = b(hex);
  const out: Uint8Array[] = [];
  for (let i = 0; i < all.length; i += 80) out.push(all.subarray(i, i + 80));
  return out;
}

describe("kat/btc.json meta", () => {
  it("is mainnet data from pinned sources, no Bitcoin API", () => {
    expect(KAT.meta.bitcoinApiUsed).toBe(false);
    expect(Object.keys(KAT.meta.sources).length).toBeGreaterThanOrEqual(10);
    expect(KAT.retargets.filter((r: { real: boolean }) => r.real).length).toBeGreaterThanOrEqual(5);
    expect(KAT.merkle.length).toBeGreaterThanOrEqual(6);
    expect(KAT.txs.length).toBeGreaterThanOrEqual(10);
    expect(KAT.chains.early.count).toBeGreaterThanOrEqual(20);
  });
});

describe("hash256", () => {
  it.each(rows(KAT.hash256))("$input", (c: { input: string; output: string; sha256: string }) => {
    expect(bytesToHex(sha256d(b(c.input)))).toBe(c.output.slice(2));
    expect(bytesToHex(sha256(b(c.input)))).toBe(c.sha256.slice(2));
  });
});

describe("headers", () => {
  it.each(rows(KAT.headers))("$name", (h: Record<string, string | number>) => {
    const p = parseHeader(b(h.raw as string));
    expect(bytesToHex(p.hash)).toBe((h.hash as string).slice(2));
    expect(toDisplay(p.hash)).toBe(h.hashDisplay);
    expect(p.version).toBe(h.version);
    expect(bytesToHex(p.prevHash)).toBe((h.prevHash as string).slice(2));
    expect(bytesToHex(p.merkleRoot)).toBe((h.merkleRoot as string).slice(2));
    expect(p.timestamp).toBe(h.timestamp);
    expect(p.bits).toBe(h.bits);
    expect(p.nonce).toBe(h.nonce);
    expect(targetFromBits(p.bits)).toBe(big(h.target as string));
    expect(blockWork(p.bits)).toBe(big(h.work as string));
    expect(checkPow(p.hash, p.bits)).toBe(true);
  });
  it("rejects wrong lengths", () => {
    expect(() => parseHeader(new Uint8Array(79))).toThrow();
    expect(() => parseHeader(new Uint8Array(81))).toThrow();
  });
});

describe("compact targets", () => {
  it("real nBits decode and round-trip", () => {
    for (const v of KAT.compact.valid) {
      expect(targetFromBits(v.bits)).toBe(big(v.target));
      expect(encodeCompact(big(v.target))).toBe(v.bits);
    }
  });
  it("Bitcoin Core SetCompact vectors (flags + values)", () => {
    for (const c of KAT.compact.core) {
      const d = decodeCompact(c.bits);
      expect(d.negative).toBe(c.negative);
      expect(d.overflow).toBe(c.overflow);
      if (!c.overflow) expect(d.target).toBe(big(c.target));
      if (c.acceptedAsTarget) expect(() => targetFromBits(c.bits)).not.toThrow();
      else expect(() => targetFromBits(c.bits)).toThrow();
    }
  });
  it("rejects negative / overflow / zero / above-limit", () => {
    for (const c of KAT.compact.invalid) expect(() => targetFromBits(c.bits)).toThrow();
  });
  it("encodes", () => {
    for (const e of KAT.compact.encode) expect(encodeCompact(big(e.target))).toBe(e.bits);
  });
});

describe("retarget", () => {
  it.each(rows(KAT.retargets))("boundary $boundary ($clamp)", (r: Record<string, string | number | boolean>) => {
    expect(retarget(r.prevBits as number, r.firstTime as number, r.lastTime as number)).toBe(r.expectedBits);
    expect(retargetClamp(r.firstTime as number, r.lastTime as number)).toBe(r.clamp);
    if (r.headersPresent) {
      const f = parseHeader(b(r.firstHeader as string));
      const l = parseHeader(b(r.lastHeader as string));
      const n = parseHeader(b(r.nextHeader as string));
      expect(bytesToHex(n.prevHash)).toBe(bytesToHex(l.hash));
      expect(retarget(l.bits, f.timestamp, l.timestamp)).toBe(n.bits);
    }
  });
});

describe("header chains", () => {
  for (const name of ["early", "late"]) {
    it(`${name}: validates across retarget and reaches the expected tip/chainwork`, () => {
      const ch = KAT.chains[name];
      const cp = ch.checkpoint;
      const steps = validateChain(
        splitHeaders(ch.afterCheckpoint.headers),
        cp.height + 1,
        [...cp.priorTimestamps, cp.epochStartTime],
        cp.epochStartTime,
        b(cp.header),
      );
      expect(bytesToHex(steps[steps.length - 1]!.hash)).toBe(ch.afterCheckpoint.tipHash.slice(2));
      const total = steps.reduce((a, s) => a + s.work, big(cp.chainwork));
      expect(total).toBe(big(ch.afterCheckpoint.tipChainwork));
    });
  }
  it("rejects mutated headers", () => {
    const cp = KAT.chains.early.checkpoint;
    for (const n of KAT.negative.headers) {
      expect(() =>
        validateChain([b(n.raw)], cp.height + 1, [...cp.priorTimestamps, cp.epochStartTime], cp.epochStartTime, b(n.parent)),
      ).toThrow();
    }
  });
});

describe("mtp + chainwork", () => {
  it("median time past", () => {
    for (const m of KAT.mtp) expect(medianTimePast(m.timestamps)).toBe(m.median);
  });
  it("bitcoinj chainwork steps", () => {
    const cw = new Map<number, bigint>(KAT.chainwork.map((c: { height: number; chainwork: string }) => [c.height, big(c.chainwork)]));
    const w = new Map<number, bigint>(KAT.chainwork.map((c: { height: number; work: string }) => [c.height, big(c.work)]));
    expect(cw.get(4032)! - cw.get(2016)!).toBe(2015n * w.get(2016)! + w.get(4032)!);
    for (const c of KAT.chainwork) expect(blockWork(parseHeader(b(c.header)).bits)).toBe(big(c.work));
  });
});

describe("merkle", () => {
  type MCase = { txid: string; proof: string[]; txIndex: number; lastDuplicated: boolean };
  it.each(rows(KAT.merkle))("$block ($txCount txs)", (m: { merkleRoot: string; header: string; cases: MCase[] }) => {
    const root = b(m.merkleRoot);
    expect(bytesToHex(parseHeader(b(m.header)).merkleRoot)).toBe(bytesToHex(root));
    for (const c of m.cases) {
      expect(merkleVerify(b(c.txid), c.proof.map(b), c.txIndex, root)).toBe(true);
      // a duplicated last leaf is its own sibling, so index^1 hashes identically; every other leaf must fail
      if (!c.lastDuplicated) expect(merkleVerify(b(c.txid), c.proof.map(b), c.txIndex ^ 1, root)).toBe(false);
    }
  });
  it("small blocks: root and proofs recomputed from all txids", () => {
    for (const m of KAT.merkle.filter((x: { txCount: number }) => x.txCount <= 8)) {
      const ids = m.cases.map((c: { txid: string }) => b(c.txid));
      expect(bytesToHex(merkleRoot(ids))).toBe(m.merkleRoot.slice(2));
      m.cases.forEach((c: { proof: string[] }, i: number) =>
        expect(merkleProof(ids, i).map(bytesToHex)).toEqual(c.proof.map((p) => p.slice(2))),
      );
    }
  });
  it("negative proofs", () => {
    for (const n of KAT.negative.merkle) expect(merkleVerify(b(n.txid), n.proof.map(b), n.txIndex, b(n.merkleRoot))).toBe(false);
  });
});

describe("transactions", () => {
  it.each(rows(KAT.txs))("$label", (t: { raw: string; txid: string; version: number; locktime: number; inputCount: number; outputs: { value: number; script: string; type: string }[] }) => {
    const tx = parseTx(b(t.raw));
    expect(bytesToHex(tx.txid)).toBe(t.txid.slice(2));
    expect(tx.version).toBe(t.version);
    expect(tx.locktime).toBe(t.locktime);
    expect(tx.inputs.length).toBe(t.inputCount);
    expect(tx.outputs.length).toBe(t.outputs.length);
    tx.outputs.forEach((o, i) => {
      expect(o.value).toBe(BigInt(t.outputs[i]!.value));
      expect(bytesToHex(o.script)).toBe(t.outputs[i]!.script.slice(2));
      expect(classifyScript(o.script)).toBe(t.outputs[i]!.type);
    });
    expect(bytesToHex(stripWitness(b(t.raw)))).toBe(t.raw.slice(2));
  });
  it.each(rows(KAT.negative.txs))("rejects: $name", (n: { raw: string }) => {
    expect(() => parseTx(b(n.raw))).toThrow();
  });
  it("varints", () => {
    for (const v of KAT.varints) {
      if (v.valid) expect(readVarint(b(v.hex))).toEqual([v.value, v.size]);
      else expect(() => readVarint(b(v.hex))).toThrow();
    }
  });
});

describe("scripts", () => {
  it("classification", () => {
    for (const s of KAT.scripts) expect(classifyScript(b(s.script))).toBe(s.type);
    for (const s of KAT.scripts)
      expect(isWithdrawalScript(b(s.script))).toBe(["p2wpkh", "p2wsh", "p2tr", "p2pkh", "p2sh"].includes(s.type));
  });
  it("sortedmulti witness script + scriptHash (BIP-67 order independent)", () => {
    for (const m of KAT.addresses.multisig) {
      const keys = m.pubkeys.map(b);
      const ws = sortedMultiScript(2, keys);
      expect(bytesToHex(ws)).toBe(m.witnessScript.slice(2));
      expect(bytesToHex(sortedMultiScript(2, keys.slice().reverse()))).toBe(m.witnessScript.slice(2));
      expect(bytesToHex(sha256(ws))).toBe(m.scriptHash.slice(2));
    }
  });
});
