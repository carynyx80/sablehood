import { describe, expect, it } from "vitest";
import { planAttestation } from "../src/plan";
import { utxoSetRoot } from "../src/root";
import { parseEnv } from "@sablehold/indexer/kit";
import { ReservesEnv } from "../src/env";

const tip = { height: 1000, hash: "ff".repeat(32) };
const utxos = [
  { txid: "aa".repeat(32), vout: 0, valueSats: 7000n, script: "0020" + "11".repeat(32), height: 990 },
  { txid: "bb".repeat(32), vout: 2, valueSats: 3000n, script: "0020" + "22".repeat(32), height: 995 },
];
const blockAt = async (h: number) => h.toString(16).padStart(64, "0");

describe("planAttestation", () => {
  it("attests at the block with exactly minConf confirmations when sources agree", async () => {
    const seen: [string, number][] = [];
    const r = await planAttestation({ read: { agree: true, tip, utxos }, minConf: 6, blockHashAt: blockAt, relayHasBlock: async (h, n) => (seen.push([h, n]), true) });
    expect("attest" in r).toBe(true);
    if (!("attest" in r)) return;
    expect(r.attest.btcHeight).toBe(995);
    expect(r.attest.blockHashDisplay).toBe((995).toString(16).padStart(64, "0"));
    // internal order = reversed display bytes
    expect(r.attest.blockHashInternal).toBe("0x" + (995).toString(16).padStart(64, "0").match(/../g)!.reverse().join(""));
    expect(seen).toEqual([[r.attest.blockHashInternal, 995]]);
    expect(r.attest.totalSats).toBe(10_000n);
    expect(r.attest.utxoSetRoot).toBe(utxoSetRoot(utxos));
    expect(r.attest.utxos[0]!.valueSats).toBe("7000");
  });
  it("does not attest when sources disagree", async () => {
    const r = await planAttestation({ read: { agree: false, reason: "UTXO sets differ" }, minConf: 6, blockHashAt: blockAt, relayHasBlock: async () => true });
    expect(r).toEqual({ skip: "sources disagree: UTXO sets differ" });
  });
  it("waits until the relay has the block", async () => {
    const r = await planAttestation({ read: { agree: true, tip, utxos }, minConf: 6, blockHashAt: blockAt, relayHasBlock: async () => false });
    expect("skip" in r && r.skip).toMatch(/relay does not have block 995/);
  });
  it("attests an empty reserve as zero with the empty root", async () => {
    const r = await planAttestation({ read: { agree: true, tip, utxos: [] }, minConf: 1, blockHashAt: blockAt, relayHasBlock: async () => true });
    expect("attest" in r && [r.attest.btcHeight, r.attest.totalSats, r.attest.utxoSetRoot]).toEqual([1000, 0n, "0x" + "00".repeat(32)]);
  });
});

describe("reserves env", () => {
  const base = {
    BITCOIN_RPC_URL: "http://127.0.0.1:8332",
    BTC_SECOND_SOURCE_URL: "https://esplora.example/api",
    RESERVES_ATTESTER_KEY: "0x" + "11".repeat(32),
    DATABASE_URL: "postgres://u:p@localhost:5432/db",
    CHAIN_ID: "46630",
    RPC_ARCHIVE_URL: "https://rpc.example",
  };
  it("defaults the interval to the risk config (600 s)", () => {
    expect(parseEnv("reserves", ReservesEnv, base).RESERVES_INTERVAL_SEC).toBe(600);
  });
  it("names missing variables without echoing values", () => {
    let message = "";
    try {
      parseEnv("reserves", ReservesEnv, { ...base, RESERVES_ATTESTER_KEY: undefined, DATABASE_URL: "mysql://secret@x" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/RESERVES_ATTESTER_KEY: is required but not set/);
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).not.toMatch(/secret/);
  });
});
