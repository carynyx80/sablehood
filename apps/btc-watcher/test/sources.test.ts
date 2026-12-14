import { describe, expect, it } from "vitest";
import { hexToBytes, merkleVerify } from "@sablehood/btc";
import { agreedBlockAt, agreedInclusion, agreedRawTx, compareUtxos, confirmed, twoSourceUtxos } from "../src/sources/compare";
import { BitcoinCoreSource } from "../src/sources/core";
import { electrumScriptHash } from "../src/sources/esplora";
import { btcToSats, toInternal } from "../src/sources/types";
import { FakeSource, buildBlock, buildTx, rev } from "./fake-source";
import { agreedPrevTxs } from "../src/jobs";
import type { EsploraSource, EsploraTx } from "../src/sources/esplora";

const SCRIPT = "0020" + "ab".repeat(32);
const u = (txid: string, vout: number, value: bigint, height: number) => ({ txid, vout, valueSats: value, script: SCRIPT, height });

function twoChains() {
  const a = new FakeSource("core");
  const b = new FakeSource("second");
  const tx1 = buildTx(1, [{ script: SCRIPT, value: 50_000n }, { script: "0014" + "11".repeat(20), value: 1_000n }]);
  const tx2 = buildTx(2, [{ script: "0014" + "22".repeat(20), value: 7n }]);
  const tx3 = buildTx(3, [{ script: SCRIPT, value: 9n }]);
  const g = buildBlock(100, "00".repeat(32), [{ txid: tx2.txid, hex: tx2.stripped }]);
  const blk = buildBlock(101, g.hash, [{ txid: tx2.txid, hex: tx2.stripped }, { txid: tx1.txid, hex: tx1.witness }, { txid: tx3.txid, hex: tx3.stripped }]);
  a.blocks = [g, blk];
  b.blocks = [g, { ...blk, txs: blk.txs.map((t) => (t.txid === tx1.txid ? { ...t, hex: tx1.stripped } : t)) }];
  return { a, b, tx1, blk };
}

describe("two-source comparison", () => {
  it("compareUtxos reports exact differences", () => {
    const d = compareUtxos([u("aa", 0, 5n, 10), u("bb", 1, 6n, 10)], [u("aa", 0, 5n, 10), u("bb", 1, 7n, 10), u("cc", 0, 1n, 9)]);
    expect(d.agree).toBe(false);
    expect(d.onlyB.map((x) => x.txid)).toEqual(["cc"]);
    expect(d.mismatched).toHaveLength(1);
    expect(compareUtxos([u("aa", 0, 5n, 10)], [u("aa", 0, 5n, 10)]).agree).toBe(true);
  });

  it("confirmed() applies minConf at the tip", () => {
    const tip = { height: 105, hash: "x" };
    expect(confirmed([u("a", 0, 1n, 100), u("b", 0, 1n, 101), u("c", 0, 1n, 0)], tip, 6).map((x) => x.txid)).toEqual(["a"]);
  });

  it("twoSourceUtxos agrees only at the same tip with identical sets", async () => {
    const { a, b } = twoChains();
    a.utxoList = [u("aa", 0, 5n, 90)];
    b.utxoList = [u("aa", 0, 5n, 90)];
    expect(await twoSourceUtxos(a, b, [SCRIPT], 6)).toMatchObject({ agree: true, utxos: [{ txid: "aa" }] });
    b.utxoList = [u("aa", 0, 6n, 90)];
    expect(await twoSourceUtxos(a, b, [SCRIPT], 6)).toMatchObject({ agree: false, reason: "UTXO sets differ" });
    b.utxoList = a.utxoList;
    b.tipOverride = { height: 102, hash: "ff" };
    expect(await twoSourceUtxos(a, b, [SCRIPT], 6)).toMatchObject({ agree: false, reason: "sources are at different tips" });
  });

  it("builds an inclusion proof only when both sources agree (witness stripped)", async () => {
    const { a, b, tx1, blk } = twoChains();
    const r = await agreedInclusion(a, b, tx1.txid, blk.hash);
    if (!r.ok) throw new Error(r.reason);
    expect(r.value.rawTx).toBe(`0x${tx1.stripped}`);
    expect(r.value.txIndex).toBe(1);
    const root = hexToBytes(blk.header).slice(36, 68);
    expect(merkleVerify(hexToBytes(rev(tx1.txid)), r.value.proof.map((p) => hexToBytes(p)), 1, root)).toBe(true);
    expect(r.value.blockHashInternal).toBe(toInternal(blk.hash));
  });

  it("refuses when transaction bytes differ", async () => {
    const { a, b, tx1, blk } = twoChains();
    b.rawOverride.set(tx1.txid, buildTx(1, [{ script: SCRIPT, value: 50_001n }]).stripped);
    expect(await agreedInclusion(a, b, tx1.txid, blk.hash)).toEqual({ ok: false, reason: "transaction bytes differ between sources" });
  });

  it("agreedRawTx returns the stripped bytes both sources agree on, hashing to the txid", async () => {
    const { a, b, tx1, blk } = twoChains();
    expect(await agreedRawTx(a, b, tx1.txid, blk.hash)).toEqual({ ok: true, value: `0x${tx1.stripped}` });
    const other = buildTx(9, [{ script: SCRIPT, value: 1n }]).stripped;
    a.rawOverride.set(tx1.txid, other);
    b.rawOverride.set(tx1.txid, other);
    expect(await agreedRawTx(a, b, tx1.txid, blk.hash)).toEqual({ ok: false, reason: "transaction does not hash to its txid" });
  });

  it("agreedPrevTxs (provePayout prevTxs) needs each previous tx confirmed and agreed", async () => {
    const { a, b, tx1, blk } = twoChains();
    const status = new Map<string, EsploraTx["status"]>([[tx1.txid, { confirmed: true, block_height: 101, block_hash: blk.hash }]]);
    const second = Object.assign(b, { tx: async (t: string) => ({ txid: t, vin: [], vout: [], status: status.get(t) ?? { confirmed: false } }) }) as unknown as EsploraSource;
    const c = { core: a as unknown as BitcoinCoreSource, second };
    expect(await agreedPrevTxs(c, [tx1.txid])).toEqual({ ok: true, value: [`0x${tx1.stripped}`] });
    expect(await agreedPrevTxs(c, [tx1.txid, "cd".repeat(32)])).toEqual({ ok: false, reason: `previous tx ${"cd".repeat(32)} is not confirmed` });
    a.rawOverride.set(tx1.txid, buildTx(1, [{ script: SCRIPT, value: 50_001n }]).stripped);
    expect(await agreedPrevTxs(c, [tx1.txid])).toEqual({ ok: false, reason: `previous tx ${tx1.txid}: transaction bytes differ between sources` });
  });

  it("refuses when the txid lists differ", async () => {
    const { a, b, tx1, blk } = twoChains();
    b.blocks[1] = { ...b.blocks[1]!, txs: b.blocks[1]!.txs.slice().reverse() };
    expect(await agreedInclusion(a, b, tx1.txid, blk.hash)).toMatchObject({ ok: false, reason: "block txid lists differ between sources" });
  });

  it("agreedBlockAt detects different blocks at a height", async () => {
    const { a, b } = twoChains();
    expect((await agreedBlockAt(a, b, 101)).block?.height).toBe(101);
    b.blocks[1] = buildBlock(101, b.blocks[0]!.hash, [{ txid: "11".repeat(32), hex: "" }]);
    expect(await agreedBlockAt(a, b, 101)).toEqual({ block: null, reason: "hash at 101 differs" });
  });
});

describe("helpers", () => {
  it("btcToSats is exact", () => {
    expect(btcToSats(0.1)).toBe(10_000_000n);
    expect(btcToSats(20999999.97690000)).toBe(2_099_999_997_690_000n);
    expect(btcToSats("0.00000001")).toBe(1n);
    expect(btcToSats(1.1)).toBe(110_000_000n);
  });

  it("electrum script hash is sha256(script) reversed", () => {
    // sha256("") reversed
    expect(electrumScriptHash("")).toBe(rev("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
  });
});

describe("Bitcoin Core client", () => {
  it("sends basic auth and converts scantxoutset amounts exactly", async () => {
    const calls: { auth: string | null; body: { method: string; params: unknown[] } }[] = [];
    const fetchFake = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ auth: (init.headers as Record<string, string>).authorization ?? null, body });
      const result = body.method === "scantxoutset"
        ? { success: true, height: 800000, bestblock: "AB".repeat(32), unspents: [{ txid: "CD".repeat(32), vout: 1, scriptPubKey: SCRIPT, amount: 0.29999999, height: 799990 }] }
        : null;
      return new Response(JSON.stringify({ result, error: null, id: 1 }));
    }) as unknown as typeof fetch;
    const core = new BitcoinCoreSource({ url: "http://node:8332", user: "u", password: "p", fetch: fetchFake });
    const r = await core.utxos([SCRIPT]);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from("u:p").toString("base64")}`);
    expect(calls[0]!.body.params).toEqual(["start", [`raw(${SCRIPT})`]]);
    expect(r.utxos[0]).toMatchObject({ txid: "cd".repeat(32), valueSats: 29_999_999n, height: 799990 });
    expect(r.tip).toEqual({ height: 800000, hash: "ab".repeat(32) });
  });

  it("surfaces RPC errors with the method name", async () => {
    const fetchFake = (async () => new Response(JSON.stringify({ result: null, error: { code: -5, message: "No such mempool or blockchain transaction" } }), { status: 500 })) as unknown as typeof fetch;
    const core = new BitcoinCoreSource({ url: "http://node:8332", fetch: fetchFake });
    await expect(core.rawTx("00".repeat(32))).rejects.toThrow(/core: getrawtransaction: No such mempool/);
  });
});
