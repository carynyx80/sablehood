import { readFileSync } from "node:fs";
import { HDKey } from "@scure/bip32";
import { describe, expect, it } from "vitest";
import {
  addressToScript,
  bytesToHex,
  deriveDepositAddress,
  hexToBytes,
  scriptToAddress,
  validateAddress,
  XPUB_VERSIONS,
  xpubFingerprint,
  type BtcNetwork,
} from "../src/index.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const KAT: any = JSON.parse(readFileSync(new URL("../../../kat/btc.json", import.meta.url), "utf8"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = (x: any): any[] => x;
const A = KAT.addresses;

describe("BIP-32 public derivation (official BIP-32 test vectors)", () => {
  it.each(rows(A.bip32PublicDerivation))("vector $vector $parentChain/$index", (c: { parent: string; index: number; child: string }) => {
    const k = HDKey.fromExtendedKey(c.parent, XPUB_VERSIONS.mainnet).deriveChild(c.index);
    expect(k.publicExtendedKey).toBe(c.child);
  });
});

describe("deriveDepositAddress", () => {
  it.each(rows(A.deposits))("$network index $index", (d: { network: BtcNetwork; index: number; address: string; scriptHash: string; witnessScript: string; scriptPubKey: string; pubkeys: string[] }) => {
    const got = deriveDepositAddress(A.depositXpubs, d.index, d.network);
    expect(got.address).toBe(d.address);
    expect(got.scriptHash).toBe(d.scriptHash);
    expect(got.witnessScript).toBe(d.witnessScript);
    expect(got.scriptPubKey).toBe(d.scriptPubKey);
    expect(got.pubkeys).toEqual(d.pubkeys);
  });
  it("is independent of xpub order (BIP-67)", () => {
    const [x, y, z] = A.depositXpubs;
    const a = deriveDepositAddress([x, y, z], 5, "mainnet");
    const b = deriveDepositAddress([z, x, y], 5, "mainnet");
    expect(a.address).toBe(b.address);
    expect(a.scriptHash).toBe(b.scriptHash);
  });
  it("rejects bad inputs", () => {
    expect(() => deriveDepositAddress(A.depositXpubs.slice(0, 2), 0, "mainnet")).toThrow();
    expect(() => deriveDepositAddress(A.depositXpubs, -1, "mainnet")).toThrow();
    expect(() => deriveDepositAddress(A.depositXpubs, 0x80000000, "mainnet")).toThrow();
    expect(() => deriveDepositAddress([A.depositXpubs[0], A.depositXpubs[1], "xpub-not-a-key"], 0, "mainnet")).toThrow();
  });
  it("fingerprints", () => {
    for (const x of A.depositXpubs) expect(xpubFingerprint(x)).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("address validation", () => {
  it.each(rows(A.valid))("$network $address", (v: { address: string; network: BtcNetwork; script: string; type: string }) => {
    expect(bytesToHex(addressToScript(v.address, v.network))).toBe(v.script.slice(2));
    const r = validateAddress(v.address, v.network);
    expect(r.valid).toBe(true);
    expect(r.type).toBe(v.type);
    const back = scriptToAddress(hexToBytes(v.script), v.network);
    expect(back.toLowerCase()).toBe(v.address.toLowerCase());
  });
  it("rejects every invalid vector on every network", () => {
    for (const a of A.invalid)
      for (const n of ["mainnet", "testnet", "signet", "regtest"] as BtcNetwork[]) expect(validateAddress(a, n).valid).toBe(false);
  });
  it("rejects cross-network use", () => {
    const main = A.valid.find((v: { network: string; type: string }) => v.network === "mainnet" && v.type === "p2wpkh");
    const p2pkh = A.valid.find((v: { network: string; type: string }) => v.network === "mainnet" && v.type === "p2pkh");
    expect(validateAddress(main.address, "testnet").valid).toBe(false);
    expect(validateAddress(p2pkh.address, "testnet").valid).toBe(false);
  });
  it("flags single-character corruption", () => {
    for (const v of A.valid.slice(0, 20)) {
      const s: string = v.address;
      const i = Math.floor(s.length / 2);
      const c = s[i] === "q" ? "p" : s[i] === "1" ? "2" : "q";
      expect(validateAddress(s.slice(0, i) + c + s.slice(i + 1), v.network).valid).toBe(false);
    }
  });
  it("withdrawable types", () => {
    const tr = A.valid.find((v: { type: string; network: string }) => v.type === "p2tr");
    expect(validateAddress(tr.address, tr.network).withdrawable).toBe(true);
    const other = A.valid.find((v: { type: string }) => v.type === "other");
    if (other) expect(validateAddress(other.address, other.network).withdrawable).toBe(false);
  });
});
