import { describe, expect, it } from "vitest";
import { MAX_PREV_TXS, planPayouts } from "../src/payouts";
import type { EsploraTx } from "../src/sources/esplora";
import { WatcherEnv } from "../src/env";
import { parseEnv } from "@sablehood/indexer/kit";

const RESERVE = "0020" + "aa".repeat(32);
const W1 = "0014" + "01".repeat(20);
const W2 = "0014" + "02".repeat(20);
const tx = (txid: string, inputs: string[], outs: [string, number][], confirmed = true, prevTxid = (_i: number) => "ff".repeat(32)): EsploraTx => ({
  txid,
  vin: inputs.map((s, i) => ({ txid: prevTxid(i), vout: i, prevout: { scriptpubkey: s, value: 1_000_000 } })),
  vout: outs.map(([scriptpubkey, value]) => ({ scriptpubkey, value })),
  status: confirmed ? { confirmed: true, block_height: 900, block_hash: "bb".repeat(32) } : { confirmed: false },
});
const pending = [
  { id: 1, script: W1, sats: 50_000, maxFeeSats: 2_000 },
  { id: 2, script: W2, sats: 30_000, maxFeeSats: 1_000 },
];

describe("payout planning", () => {
  it("matches outputs to withdrawals with strictly increasing vouts", () => {
    const plans = planPayouts(pending, [tx("c1", [RESERVE], [[RESERVE, 900_000], [W2, 29_000], [W1, 48_000]])], new Set([RESERVE]));
    expect(plans).toEqual([{ txid: "c1", blockHash: "bb".repeat(32), height: 900, ids: [2, 1], vouts: [1, 2], prevTxids: ["ff".repeat(32)] }]);
  });

  it("requires EVERY input to spend a reserve output (provePayout rejects any other input)", () => {
    const outsider = "0014" + "99".repeat(20);
    expect(planPayouts(pending, [tx("c6", [RESERVE, outsider], [[W1, 50_000]])], new Set([RESERVE]))).toEqual([]);
    expect(planPayouts(pending, [tx("c7", [outsider, RESERVE], [[W1, 50_000]])], new Set([RESERVE]))).toEqual([]);
    const noPrevout: EsploraTx = { ...tx("c8", [RESERVE], [[W1, 50_000]]), vin: [{ txid: "ff".repeat(32), vout: 0, prevout: null }] };
    expect(planPayouts(pending, [noPrevout], new Set([RESERVE]))).toEqual([]);
  });

  it("lists the distinct previous txs (provePayout prevTxs) and respects MAX_PREV_TXS", () => {
    const ids = ["01", "02", "01"].map((b) => b.repeat(32));
    expect(planPayouts(pending, [tx("c9", [RESERVE, RESERVE, RESERVE], [[W1, 50_000]], true, (i) => ids[i]!)], new Set([RESERVE]))[0]!.prevTxids).toEqual([ids[0], ids[1]]);
    const many = (n: number) => tx("ca", Array(n).fill(RESERVE), [[W1, 50_000]], true, (i) => i.toString(16).padStart(64, "0"));
    expect(planPayouts(pending, [many(MAX_PREV_TXS)], new Set([RESERVE]))).toHaveLength(1);
    expect(planPayouts(pending, [many(MAX_PREV_TXS + 1)], new Set([RESERVE]))).toEqual([]);
  });

  it("ignores transactions that do not spend reserve outputs (e.g. a user paying themselves)", () => {
    expect(planPayouts(pending, [tx("c2", ["0014" + "99".repeat(20)], [[W1, 60_000]])], new Set([RESERVE]))).toEqual([]);
  });

  it("ignores underpaid outputs and unconfirmed transactions", () => {
    expect(planPayouts(pending, [tx("c3", [RESERVE], [[W1, 47_999]])], new Set([RESERVE]))).toEqual([]);
    expect(planPayouts(pending, [tx("c4", [RESERVE], [[W1, 50_000]], false)], new Set([RESERVE]))).toEqual([]);
  });

  it("never uses one output for two withdrawals to the same script", () => {
    const same = [{ id: 1, script: W1, sats: 50_000, maxFeeSats: 0 }, { id: 2, script: W1, sats: 50_000, maxFeeSats: 0 }];
    expect(planPayouts(same, [tx("c5", [RESERVE], [[W1, 50_000]])], new Set([RESERVE]))[0]).toMatchObject({ ids: [1], vouts: [0] });
  });
});

describe("watcher env", () => {
  const base = { BITCOIN_RPC_URL: "http://node:8332", BTC_SECOND_SOURCE_URL: "https://esplora.example/api", DATABASE_URL: "postgres://x@h/db", CHAIN_ID: "46630", RPC_ARCHIVE_URL: "https://rpc.example" };
  it("defaults to mainnet and no operator", () => {
    const e = parseEnv("btc-watcher", WatcherEnv, base);
    expect(e.BTC_NETWORK).toBe("mainnet");
    expect(e.OPERATOR_PRIVATE_KEY).toBeUndefined();
  });
  it("requires three xpubs with an operator key and refuses xprv", () => {
    expect(() => parseEnv("btc-watcher", WatcherEnv, { ...base, OPERATOR_PRIVATE_KEY: `0x${"22".repeat(32)}` })).toThrow(/CUSTODY_XPUBS: exactly three/);
    expect(() => parseEnv("btc-watcher", WatcherEnv, { ...base, CUSTODY_XPUBS: "xprv9s21Z,b,c" })).toThrow(/PRIVATE keys are refused/);
  });
  it("requires both Bitcoin sources", () => {
    expect(() => parseEnv("btc-watcher", WatcherEnv, { ...base, BTC_SECOND_SOURCE_URL: "" })).toThrow(/BTC_SECOND_SOURCE_URL: is required/);
  });
});
