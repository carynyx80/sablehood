import { describe, expect, it } from "vitest";
import { checkInclusion, compareWithAttestation, findUtxo, parseUtxoList, utxoProof, utxoSetRoot, verifyUtxoProof, utxoLeaf } from "@/lib/bridge/reserves";
import { apiGet, depositsSchema, reservesSchema } from "@/lib/bridge/api";

// docs/reserves-root.md fixed vector
const VECTOR = [
  { txid: "bb".repeat(32), vout: 0, valueSats: "50000000", script: "0020" + "11".repeat(32) },
  { txid: "aa".repeat(32), vout: 1, valueSats: "1000", script: "0014" + "22".repeat(20) },
  { txid: "aa".repeat(32), vout: 0, valueSats: "2100000000000000", script: "0020" + "33".repeat(32) },
];
const ROOT = "0xfbd16cd9feaa9cccb52dce5b7a28acaa813cee4e97c030bd7317c7ff163a30d0";

describe("reserve list checks", () => {
  it("recomputes the documented root and total", () => {
    expect(utxoSetRoot(VECTOR)).toBe(ROOT);
    const c = compareWithAttestation(VECTOR, { totalSats: 2_100_000_050_001_000n, utxoSetRoot: ROOT });
    expect(c).toMatchObject({ rootMatches: true, totalMatches: true });
    expect(compareWithAttestation(VECTOR.slice(1), { totalSats: 1n, utxoSetRoot: ROOT })).toMatchObject({ rootMatches: false, totalMatches: false });
  });
  it("builds a proof for every leaf that folds to the root (odd node promoted)", () => {
    for (let i = 0; i < VECTOR.length; i++) {
      const sortedLeaf = utxoLeaf([...VECTOR].sort((a, b) => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.vout - b.vout))[i]!);
      const steps = utxoProof(VECTOR, i);
      expect(verifyUtxoProof(sortedLeaf, steps, ROOT)).toBe(true);
    }
    // the promoted third leaf has one step (the pair node), the first two have two
    expect(utxoProof(VECTOR, 2)).toHaveLength(1);
    expect(utxoProof(VECTOR, 0)).toHaveLength(2);
  });
  it("proofs hold for larger lists", () => {
    const list = Array.from({ length: 13 }, (_, i) => ({ txid: i.toString(16).padStart(64, "0"), vout: i % 3, valueSats: String(1000 + i), script: "0014" + "ab".repeat(20) }));
    const root = utxoSetRoot(list);
    for (let i = 0; i < list.length; i++) {
      const steps = utxoProof(list, i);
      expect(verifyUtxoProof(utxoLeaf(list[i]!), steps, root)).toBe(true);
      expect(verifyUtxoProof(utxoLeaf(list[(i + 1) % list.length]!), steps, root)).toBe(false);
    }
  });
  it("inclusion check against the on-chain root", () => {
    const ok = checkInclusion(VECTOR, { txid: "aa".repeat(32), vout: 1 }, ROOT);
    expect(ok.status).toBe("included");
    if (ok.status === "included") expect(ok.provesAgainstChain).toBe(true);
    const otherRoot = checkInclusion(VECTOR, { txid: "AA".repeat(32), vout: 1 }, "0x" + "00".repeat(32));
    expect(otherRoot.status === "included" && otherRoot.provesAgainstChain).toBe(false);
    expect(checkInclusion(VECTOR, { txid: "aa".repeat(32), vout: 7 }, ROOT).status).toBe("not-in-list");
    expect(checkInclusion(VECTOR, { txid: "aa".repeat(32), vout: 1, valueSats: 999n }, ROOT).status).toBe("fields-differ");
    expect(findUtxo(VECTOR, "0x" + "bb".repeat(32), 0)).toBe(2);
  });
  it("parses the published list in the api and plain forms", () => {
    expect(parseUtxoList(JSON.stringify(VECTOR))).toMatchObject({ ok: true });
    expect(parseUtxoList({ utxos: VECTOR })).toMatchObject({ ok: true });
    expect(parseUtxoList({ snapshot: { utxos: VECTOR } })).toMatchObject({ ok: true });
    expect(parseUtxoList("{nope").ok).toBe(false);
    expect(parseUtxoList([{ ...VECTOR[0], vout: -1 }]).ok).toBe(false);
    expect(parseUtxoList([VECTOR[0], VECTOR[0]]).ok).toBe(false);
  });
});

describe("api client failure states", () => {
  const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  it("not configured, unreachable, http errors, bad shape, ok", async () => {
    expect(await apiGet("/v1/reserves", reservesSchema, { base: null })).toEqual({ status: "not-configured" });
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await apiGet("/v1/reserves", reservesSchema, { base: "http://x", fetch: down })).toEqual({ status: "unreachable", error: "fetch failed" });
    expect(await apiGet("/v1/reserves", reservesSchema, { base: "http://x", fetch: respond(503, { error: "db-unavailable" }) })).toEqual({ status: "http-error", httpStatus: 503, code: "db-unavailable", retryAfterSec: null });
    expect(await apiGet("/v1/reserves", reservesSchema, { base: "http://x", fetch: respond(429, { statusCode: 429, error: "rate-limited", retryAfterSec: 30 }) })).toMatchObject({ status: "http-error", httpStatus: 429, retryAfterSec: 30 });
    expect((await apiGet("/v1/reserves", reservesSchema, { base: "http://x", fetch: respond(200, { nope: 1 }) })).status).toBe("bad-shape");
    const ok = await apiGet("/v1/bridge/deposits/0xabc", depositsSchema, {
      base: "http://x/",
      fetch: respond(200, { address: "0xabc", depositAddress: null, deposits: [], observedPayments: [{ txid: "0x01", vout: 0, status: "mempool", btcBlockHash: null, agreed: true, firstSeen: "2026-12-14T00:00:00Z" }] }),
    });
    expect(ok.status).toBe("ok");
  });
  it("reserves response with a snapshot", async () => {
    const body = {
      attestation: { attestationId: 1, btcHeight: 10, btcBlockHash: "0x" + "00".repeat(32), totalSats: "2100000050001000", utxoSetRoot: ROOT, attestedAt: 1, txHash: "0x" + "11".repeat(32), blockNumber: 3 },
      snapshot: { btcHeight: 10, btcBlockHash: "0x" + "00".repeat(32), totalSats: 2100000050001000, utxoSetRoot: ROOT, attestTx: null, utxos: VECTOR },
      recomputed: null,
      reserveScripts: [],
      rootVersion: 1,
    };
    const r = await apiGet("/v1/reserves", reservesSchema, { base: "http://x", fetch: respond(200, body) });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(parseUtxoList(r.data.snapshot!.utxos).ok).toBe(true);
  });
});
