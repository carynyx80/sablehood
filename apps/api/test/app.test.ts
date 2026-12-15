import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDeployments } from "@sablehood/abi";
import { createLogger, parseEnv } from "@sablehood/indexer/kit";
import { migrateDb, openPglite, type DbHandle } from "@sablehood/indexer/db";
import * as t from "@sablehood/indexer/schema";
import { utxoSetRoot } from "@sablehood/reserves/root";
import { buildApp, type ApiDeps } from "../src/app";
import { ApiEnv } from "../src/env";
import { candidateRoutes, encodePath, quote } from "../src/spot";

const lines: string[] = [];
const log = createLogger("api-test", { sink: (l) => lines.push(l) });
const ALICE = "0x00000000000000000000000000000000000000Aa";
const deployments = parseDeployments({
  chainId: 31337,
  commit: "3a28f70aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  compiler: { version: "0.8.26", optimizer: true, runs: 10000, viaIR: false, evmVersion: "cancun" },
  contracts: { SableBridge: { address: "0x5FbDB2315678afecb367f032d93F642f64180aa3", deployTx: `0x${"ab".repeat(32)}`, block: 1 } },
});

const base = (over: Partial<ApiDeps> = {}): ApiDeps => ({
  chainId: 31337,
  corsOrigins: ["https://app.example"],
  rateLimitPerMin: 1000,
  btcNetwork: "mainnet",
  btcApiBase: null,
  relayerUrl: null,
  deployments: null,
  db: null,
  client: null,
  rpcProbes: [],
  btc: { core: null, second: null },
  venues: [],
  quoteRpc: null,
  fetch: (() => { throw new Error("network disabled in tests"); }) as unknown as typeof fetch,
  log,
  ...over,
});

const DATA_ROUTES = [
  `/v1/accounts/${ALICE}`,
  `/v1/bridge/deposits/${ALICE}`,
  `/v1/bridge/withdrawals/${ALICE}`,
  "/v1/reserves",
  "/v1/markets",
  "/v1/markets/0/rounds",
  `/v1/positions/${ALICE}`,
  "/v1/pool",
];

describe("api with no deployments and no database", () => {
  it("serves /healthz", async () => {
    const app = await buildApp(base());
    const r = await app.inject({ method: "GET", url: "/healthz" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, service: "api" });
  });

  it("reports real status: nothing configured, contracts not deployed", async () => {
    const app = await buildApp(base());
    const s = (await app.inject({ method: "GET", url: "/v1/status" })).json();
    expect(s.ok).toBe(false);
    expect(s.contracts).toBe("not-deployed");
    expect(s.rpc).toEqual({ error: "not-configured" });
    expect(s.bitcoin.core).toEqual({ ok: false, error: "not-configured" });
    expect(s.bitcoin.needed).toBe(false); // no bridge deployed: Bitcoin sources are not required
    expect(s.db).toEqual({ ok: false, error: "not-configured" });
    expect(s.bridge).toBeNull();
  });

  it("probes each configured RPC and Bitcoin source", async () => {
    const tip = { height: 900_000, hash: "00".repeat(32) };
    const app = await buildApp(base({
      rpcProbes: [
        { name: "archive", host: "rpc.example", blockNumber: async () => 123n },
        { name: "fallback", host: "rpc2.example", blockNumber: async () => { throw new Error("connect ECONNREFUSED"); } },
      ],
      btc: { core: { tip: async () => tip } as never, second: { tip: async () => tip } as never },
    }));
    const s = (await app.inject({ method: "GET", url: "/v1/status" })).json();
    expect(s.rpc[0]).toMatchObject({ name: "archive", host: "rpc.example", ok: true, blockNumber: "123" });
    expect(s.rpc[1]).toMatchObject({ name: "fallback", ok: false, error: "connect ECONNREFUSED" });
    expect(s.bitcoin).toMatchObject({ core: { ok: true, height: 900_000 }, second: { ok: true }, agree: true });
  });

  it("answers 503 not-deployed on every data route, never placeholder data", async () => {
    const app = await buildApp(base());
    for (const url of DATA_ROUTES) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode, url).toBe(503);
      expect(r.json(), url).toEqual({ error: "not-deployed" });
    }
  });

  it("answers 503 db-unavailable when deployed without a database", async () => {
    const app = await buildApp(base({ deployments }));
    for (const url of DATA_ROUTES) {
      const r = await app.inject({ method: "GET", url });
      expect(r.json(), url).toEqual({ error: "db-unavailable" });
    }
    const s = (await app.inject({ method: "GET", url: "/v1/status" })).json();
    expect(s.contracts).toBe("deployed");
    expect(s.bridge).toEqual({ error: "rpc-not-configured" });
  });

  it("validates addresses before anything else", async () => {
    const app = await buildApp(base());
    const r = await app.inject({ method: "GET", url: "/v1/accounts/0x1234" });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: "invalid-address" });
    expect((await app.inject({ method: "GET", url: "/v1/markets/x/rounds" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/v1/markets/1/rounds?from=10&to=5" })).statusCode).toBe(400);
  });

  it("spot quotes are 501 not-configured without a verified quoter", async () => {
    const app = await buildApp(base());
    const r = await app.inject({ method: "GET", url: "/v1/spot/quote?tokenIn=0x0000000000000000000000000000000000000001&tokenOut=0x0000000000000000000000000000000000000002&amountIn=1" });
    expect(r.statusCode).toBe(501);
    expect(r.json().error).toBe("not-configured");
  });

  it("BTC scan: 503 without BTC_API_BASE, 400 on bad address, proxies and caches otherwise", async () => {
    expect((await (await buildApp(base())).inject({ method: "GET", url: "/v1/scan/btc/bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" })).statusCode).toBe(503);
    const calls: string[] = [];
    const fakeFetch = (async (u: string) => {
      calls.push(u);
      return new Response(JSON.stringify(u.endsWith("/utxo") ? [] : u.endsWith("/txs") ? [] : { chain_stats: { funded_txo_sum: 0 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const app = await buildApp(base({ btcApiBase: "https://esplora.example/api/", fetch: fakeFetch }));
    expect((await app.inject({ method: "GET", url: "/v1/scan/btc/notanaddress" })).statusCode).toBe(400);
    const addr = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
    const r1 = await app.inject({ method: "GET", url: `/v1/scan/btc/${addr}` });
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toMatchObject({ address: addr, source: "esplora.example", utxo: [], cachedForSec: 60 });
    expect(calls).toEqual([`https://esplora.example/api/address/${addr}`, `https://esplora.example/api/address/${addr}/utxo`, `https://esplora.example/api/address/${addr}/txs`]);
    await app.inject({ method: "GET", url: `/v1/scan/btc/${addr}` });
    expect(calls).toHaveLength(3); // served from the 60 s cache
  });

  it("cancel relay: 503 not-deployed, then forwards to the relayer", async () => {
    expect((await (await buildApp(base({ relayerUrl: "http://relayer.internal" }))).inject({ method: "POST", url: "/v1/relay/cancel", payload: {} })).json()).toEqual({ error: "not-deployed" });
    expect((await (await buildApp(base({ deployments }))).inject({ method: "POST", url: "/v1/relay/cancel", payload: {} })).json()).toEqual({ error: "not-configured" });
    let seen: { url: string; body: string } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, body: String(init.body) };
      return new Response(JSON.stringify({ status: "accepted" }), { status: 202 });
    }) as unknown as typeof fetch;
    const app = await buildApp(base({ deployments, relayerUrl: "http://relayer.internal/", fetch: fakeFetch }));
    const r = await app.inject({ method: "POST", url: "/v1/relay/cancel", payload: { target: "vault" } });
    expect(r.statusCode).toBe(202);
    expect(seen).toEqual({ url: "http://relayer.internal/relay/cancel", body: JSON.stringify({ target: "vault" }) });
  });

  it("sends CORS headers only to the configured origin", async () => {
    const app = await buildApp(base());
    const ok = await app.inject({ method: "GET", url: "/healthz", headers: { origin: "https://app.example" } });
    expect(ok.headers["access-control-allow-origin"]).toBe("https://app.example");
    const other = await app.inject({ method: "GET", url: "/healthz", headers: { origin: "https://evil.example" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rate limits per client", async () => {
    const app = await buildApp(base({ rateLimitPerMin: 3 }));
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await app.inject({ method: "GET", url: "/healthz" })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it("logs route patterns, never addresses", async () => {
    lines.length = 0;
    const app = await buildApp(base());
    await app.inject({ method: "GET", url: `/v1/positions/${ALICE}` });
    expect(lines.join("\n")).toContain("/v1/positions/:address");
    expect(lines.join("\n").toLowerCase()).not.toContain(ALICE.toLowerCase());
  });
});

describe("api with a database (PGlite)", () => {
  let h: DbHandle;
  beforeAll(async () => {
    h = await openPglite();
    await migrateDb(h);
  }, 60_000);
  afterAll(async () => h?.close());

  it("serves /v1/reserves with an independently recomputed root", async () => {
    const utxos = [
      { txid: "aa".repeat(32), vout: 0, valueSats: "70000", script: "0020" + "11".repeat(32), height: 10 },
      { txid: "bb".repeat(32), vout: 1, valueSats: "30000", script: "0020" + "22".repeat(32), height: 11 },
    ];
    const root = utxoSetRoot(utxos);
    await h.db.insert(t.attestations).values({ key: "31337:att:1", chainId: 31337, attestationId: 1, btcHeight: 12, btcBlockHash: "0x" + "cc".repeat(32), totalSats: "100000", utxoSetRoot: root, attestedAt: 1, txHash: "0x" + "dd".repeat(32), blockNumber: 5 });
    await h.db.insert(t.reserveSnapshots).values({ btcHeight: 12, btcBlockHash: "0x" + "cc".repeat(32), totalSats: 100000, utxoSetRoot: root, utxos });
    const app = await buildApp(base({ deployments, db: h.db }));
    const r = await app.inject({ method: "GET", url: "/v1/reserves" });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.recomputed).toMatchObject({ root, rootMatches: true, totalMatches: true });
    expect(body.snapshot.utxos).toHaveLength(2);
  });

  it("returns empty lists (not 404, not placeholders) for an unknown account", async () => {
    const app = await buildApp(base({ deployments, db: h.db }));
    const r = await app.inject({ method: "GET", url: `/v1/positions/${ALICE}` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ address: ALICE.toLowerCase(), positions: [], orders: [], liquidations: [] });
    const w = await app.inject({ method: "GET", url: `/v1/bridge/withdrawals/${ALICE}` });
    expect(w.json()).toEqual({ address: ALICE.toLowerCase(), withdrawals: [] });
    const p = await app.inject({ method: "GET", url: "/v1/pool" });
    expect(p.json()).toEqual({ realisedTotalsByKind: [], recentFlows: [], withdrawalQueue: [] });
    const s = (await app.inject({ method: "GET", url: "/v1/status" })).json();
    expect(s.db.ok).toBe(true);
    expect(s.services).toEqual([]);
  });
});

describe("spot quoting", () => {
  const A = "0x00000000000000000000000000000000000000a1";
  const B = "0x00000000000000000000000000000000000000b2";
  const W = "0x00000000000000000000000000000000000000c3";
  it("encodes Uniswap v3 paths", () => {
    expect(encodePath({ tokens: [A, B], fees: [3000] })).toBe(`${A}000bb8${B.slice(2)}`);
  });
  it("enumerates direct and hub routes", () => {
    const r = candidateRoutes(A, B, { feeTiers: [500, 3000], hubs: [W, A] });
    expect(r).toHaveLength(2 + 4);
  });
  it("picks the best route at one pinned block", async () => {
    const { encodeFunctionResult } = await import("viem");
    const { QUOTER_V2_ABI } = await import("../src/spot");
    const blocks: bigint[] = [];
    const venue = { name: "uniswap-v3", quoterV2: { value: W as `0x${string}`, sourceUrl: "https://example", asOf: "2026-12-14", verified: true }, feeTiers: [500, 3000], hubs: [], tokens: [A, B] as `0x${string}`[] };
    const r = await quote([venue], { tokenIn: A, tokenOut: B, amountIn: "1000" }, {
      blockNumber: async () => 77n,
      call: async ({ data, blockNumber }) => {
        blocks.push(blockNumber);
        if (data.includes("0001f4")) throw new Error("no pool"); // 500 tier missing
        return encodeFunctionResult({ abi: QUOTER_V2_ABI, functionName: "quoteExactInput", result: [990n, [], [], 80_000n] });
      },
    });
    expect(r.status).toBe(200);
    if (r.status !== 200) return;
    expect(r.body.best).toMatchObject({ fees: [3000], amountOut: "990" });
    expect(r.body.routes.map((x) => x.amountOut)).toEqual([null, "990"]);
    expect(blocks).toEqual([77n, 77n]);
    expect((await quote([venue], { tokenIn: A, tokenOut: W, amountIn: "1" }, { blockNumber: async () => 1n, call: async () => undefined })).status).toBe(400);
  });
});

describe("api env", () => {
  it("boots with only CHAIN_ID and CORS_ORIGIN", () => {
    const e = parseEnv("api", ApiEnv, { CHAIN_ID: "4663", CORS_ORIGIN: "https://app.example, https://www.app.example" });
    expect(e.CORS_ORIGIN).toEqual(["https://app.example", "https://www.app.example"]);
    expect(e.RATE_LIMIT_PER_MIN).toBe(120);
    expect(e.DATABASE_URL).toBeUndefined();
  });
  it("rejects a CORS origin with a path and names missing CHAIN_ID", () => {
    expect(() => parseEnv("api", ApiEnv, { CHAIN_ID: "4663", CORS_ORIGIN: "https://app.example/path" })).toThrow(/CORS_ORIGIN/);
    expect(() => parseEnv("api", ApiEnv, { CORS_ORIGIN: "https://app.example" })).toThrow(/CHAIN_ID: is required but not set/);
  });
});
