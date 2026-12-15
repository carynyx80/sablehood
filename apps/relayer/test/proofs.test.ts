import { describe, expect, it } from "vitest";
import { bytesToHex, concatBytes, encodeVarint, sha256d, u32LE } from "@sablehood/btc";
import { MAX_PREV_TXS, p2wshHash, spentScripts } from "../src/proofs";

// Minimal stripped (non-witness) serialization, enough for parseTx.
const u64 = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};
function tx(inputs: { txid: Uint8Array; vout: number }[], outputs: string[], lock = 0): Uint8Array {
  const ins = inputs.map((i) => concatBytes(i.txid, u32LE(i.vout), encodeVarint(0), u32LE(0xffffffff)));
  const outs = outputs.map((s) => {
    const sc = Uint8Array.from(Buffer.from(s, "hex"));
    return concatBytes(u64(1000n), encodeVarint(sc.length), sc);
  });
  return concatBytes(u32LE(2), encodeVarint(ins.length), ...ins, encodeVarint(outs.length), ...outs, u32LE(lock));
}
const hex = (b: Uint8Array) => bytesToHex(b);
const RESERVE = `0020${"11".repeat(32)}`;
const DEPOSIT = `0020${"22".repeat(32)}`;
const OUTSIDER = `0014${"33".repeat(20)}`;

describe("payout funding evidence (provePayout prevTxs)", () => {
  const fundA = tx([{ txid: new Uint8Array(32).fill(9), vout: 0 }], [RESERVE, OUTSIDER], 1);
  const fundB = tx([{ txid: new Uint8Array(32).fill(8), vout: 0 }], [DEPOSIT], 2);
  const payout = tx([{ txid: sha256d(fundA), vout: 0 }, { txid: sha256d(fundB), vout: 0 }], [OUTSIDER]);

  it("resolves the spent script of every input, whatever the order of the previous txs", () => {
    expect(spentScripts(hex(payout), [hex(fundB), `0x${hex(fundA)}`])).toEqual({ ok: true, scripts: [RESERVE, DEPOSIT] });
  });

  it("reports what the contract would reject", () => {
    expect(spentScripts(hex(payout), [])).toMatchObject({ ok: false, reason: expect.stringMatching(/0 previous txs/) });
    expect(spentScripts(hex(payout), Array(MAX_PREV_TXS + 1).fill(hex(fundA)))).toMatchObject({ ok: false });
    expect(spentScripts(hex(payout), [hex(fundA)])).toEqual({ ok: false, reason: "input 1: previous tx not supplied" });
    const tampered = fundB.slice();
    tampered[tampered.length - 5]! ^= 1;
    expect(spentScripts(hex(payout), [hex(fundA), hex(tampered)])).toEqual({ ok: false, reason: "input 1: previous tx not supplied" });
    const beyond = tx([{ txid: sha256d(fundA), vout: 5 }], [OUTSIDER]);
    expect(spentScripts(hex(beyond), [hex(fundA)])).toEqual({ ok: false, reason: "input 0: previous tx has no output 5" });
    expect(spentScripts("zz", [hex(fundA)])).toMatchObject({ ok: false });
  });

  it("a payout funded by a non-reserve output resolves to that script (the job then refuses it)", () => {
    const bad = tx([{ txid: sha256d(fundA), vout: 1 }], [OUTSIDER]);
    expect(spentScripts(hex(bad), [hex(fundA)])).toEqual({ ok: true, scripts: [OUTSIDER] });
  });

  it("extracts P2WSH script hashes", () => {
    expect(p2wshHash(`0x${RESERVE}`)).toBe("11".repeat(32));
    expect(p2wshHash(OUTSIDER)).toBeNull();
  });
});

describe("reserve script lookup (indexer tables)", () => {
  it("accepts registered deposit P2WSH and declared reserve scripts only, per chain", async () => {
    const { openPglite, migrateDb } = await import("@sablehood/indexer/db");
    const { depositAddresses, reserveScripts } = await import("@sablehood/indexer/schema");
    const { nonReserveScripts } = await import("../src/jobs");
    const h = await openPglite();
    try {
      await migrateDb(h);
      await h.db.insert(reserveScripts).values({ key: "1:k", chainId: 1, scriptKeccak: `0x${"aa".repeat(32)}`, script: `0x${RESERVE}`, descriptor: "wsh(sortedmulti(...))", blockNumber: 1 });
      await h.db.insert(depositAddresses).values([
        { key: "1:a", chainId: 1, account: "0xa", idx: 0, scriptHash: `0x${"22".repeat(32)}`, requestedBlock: 1, registeredBlock: 2, blockNumber: 2 },
        { key: "2:a", chainId: 2, account: "0xa", idx: 0, scriptHash: `0x${"44".repeat(32)}`, requestedBlock: 1, registeredBlock: 2, blockNumber: 2 },
      ]);
      const c = { db: h.db, chainId: 1 };
      expect(await nonReserveScripts(c, [RESERVE, `0x${DEPOSIT}`, RESERVE])).toEqual([]);
      expect(await nonReserveScripts(c, [RESERVE, OUTSIDER, `0020${"44".repeat(32)}`])).toEqual([OUTSIDER, `0020${"44".repeat(32)}`]);
      expect(await nonReserveScripts(c, [])).toEqual([]);
    } finally {
      await h.close();
    }
  });
});
