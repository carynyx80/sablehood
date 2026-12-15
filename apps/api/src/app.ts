// Fastify app. Built from injected dependencies so tests run it with `inject` and no network.
// Honesty rules: with no deployments every data route answers 503 {error:"not-deployed"}; with no database
// 503 {error:"db-unavailable"}; nothing is ever filled with placeholder values.
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { isAddress, type Address, type PublicClient } from "viem";
import { addressOf, ReserveLedgerAbi, SableBridgeAbi, type Deployments } from "@sablehood/abi";
import { validateAddress, type BtcNetwork } from "@sablehood/btc";
import { errorMessage, type Logger } from "@sablehood/indexer/kit";
import { pingDb, type Db } from "@sablehood/indexer/db";
import * as t from "@sablehood/indexer/schema";
import type { BtcSource } from "@sablehood/btc-watcher/sources";
import { verifyAttestation, ROOT_VERSION } from "@sablehood/reserves/root";
import type { SpotVenue } from "./config/spot";
import { quote, type QuoteCall } from "./spot";

export interface RpcProbe {
  name: string;
  host: string;
  blockNumber(): Promise<bigint>;
}

export interface ApiDeps {
  chainId: number;
  corsOrigins: string[];
  rateLimitPerMin: number;
  btcNetwork: BtcNetwork;
  btcApiBase: string | null;
  relayerUrl: string | null;
  deployments: Deployments | null;
  db: Db | null;
  client: PublicClient | null;
  rpcProbes: RpcProbe[];
  btc: { core: BtcSource | null; second: BtcSource | null };
  venues: SpotVenue[];
  quoteRpc: QuoteCall | null;
  fetch: typeof fetch;
  log: Logger;
  now?: () => number;
}

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
const timed = async <T>(f: () => Promise<T>, ms = 5_000): Promise<{ ok: true; value: T; latencyMs: number } | { ok: false; error: string; latencyMs: number }> => {
  const t0 = Date.now();
  try {
    const value = await Promise.race([f(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
    return { ok: true, value, latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: errorMessage(e), latencyMs: Date.now() - t0 };
  }
};

const AddressParam = z.object({ address: z.string().refine((a) => isAddress(a, { strict: false }), "invalid address") });
const RoundsQuery = z.object({
  from: z.string().regex(/^\d{1,12}$/).optional(),
  to: z.string().regex(/^\d{1,12}$/).optional(),
});
const MAX_ROUNDS = 5_000;

export async function buildApp(d: ApiDeps): Promise<FastifyInstance> {
  const now = d.now ?? Date.now;
  // Fastify's own request logging is off: it would log URLs, which carry addresses. We log route patterns only.
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 16_384 });
  app.setReplySerializer((payload) => JSON.stringify(payload, replacer));
  await app.register(cors, { origin: d.corsOrigins, methods: ["GET", "POST"] });
  await app.register(rateLimit, { max: d.rateLimitPerMin, timeWindow: "1 minute", errorResponseBuilder: (_req, ctx) => ({ statusCode: 429, error: "rate-limited", retryAfterSec: Math.ceil(ctx.ttl / 1000) }) });
  app.addHook("onResponse", async (req, reply) => {
    d.log.info("request", { method: req.method, route: req.routeOptions.url ?? "unmatched", status: reply.statusCode, ms: Math.round(reply.elapsedTime) });
  });
  app.setErrorHandler((err: { statusCode?: number; message?: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) d.log.error("handler failed", { route: req.routeOptions.url, err: errorMessage(err) });
    return reply.code(status).send(status === 429 ? err : { error: status === 500 ? "internal" : "bad-request" });
  });

  const deployed = !!d.deployments;
  /** Gate for data routes: contracts first (nothing to show otherwise), then the database. */
  const gate = (reply: FastifyReply): Db | null => {
    if (!deployed) {
      void reply.code(503).send({ error: "not-deployed" });
      return null;
    }
    if (!d.db) {
      void reply.code(503).send({ error: "db-unavailable" });
      return null;
    }
    return d.db;
  };
  const dbFail = (reply: FastifyReply, e: unknown) => {
    d.log.warn("db query failed", { err: errorMessage(e) });
    return reply.code(503).send({ error: "db-unavailable" });
  };
  const addr = (params: unknown, reply: FastifyReply): string | null => {
    const p = AddressParam.safeParse(params);
    if (!p.success) {
      void reply.code(400).send({ error: "invalid-address" });
      return null;
    }
    return p.data.address.toLowerCase();
  };
  const chain = d.chainId;

  app.get("/healthz", async () => ({ ok: true, service: "api" }));

  // ------------------------------------------------------------------------------------------ status
  let statusCache: { at: number; body: unknown } | null = null;
  app.get("/v1/status", async () => {
    if (statusCache && now() - statusCache.at < 5_000) return statusCache.body;
    const [rpc, core, second, db] = await Promise.all([
      Promise.all(d.rpcProbes.map(async (p) => {
        const r = await timed(() => p.blockNumber());
        return { name: p.name, host: p.host, ok: r.ok, latencyMs: r.latencyMs, ...(r.ok ? { blockNumber: r.value.toString() } : { error: r.error }) };
      })),
      d.btc.core ? timed(() => d.btc.core!.tip()) : null,
      d.btc.second ? timed(() => d.btc.second!.tip()) : null,
      d.db ? pingDb(d.db) : null,
    ]);
    const btcView = (r: Awaited<ReturnType<typeof timed<{ height: number; hash: string }>>> | null) =>
      r === null ? { ok: false, error: "not-configured" } : r.ok ? { ok: true, latencyMs: r.latencyMs, height: r.value.height, hash: r.value.hash } : { ok: false, latencyMs: r.latencyMs, error: r.error };
    const coreV = btcView(core);
    const secondV = btcView(second);

    let services: unknown = { error: d.db ? "db-unavailable" : "not-configured" };
    const signers: { service: string; address: Address }[] = [];
    if (d.db && db && (db as { ok: boolean }).ok) {
      try {
        const rows = await d.db.select().from(t.serviceHeartbeats);
        services = rows.map((r) => {
          const st = r.status as Record<string, unknown>;
          for (const k of ["sender", "attester"]) {
            const s = st?.[k] as { signer?: string } | undefined;
            if (s?.signer && isAddress(s.signer)) signers.push({ service: r.service, address: s.signer as Address });
          }
          return { service: r.service, updatedAt: r.updatedAt, ageSec: Math.round((now() - r.updatedAt.getTime()) / 1000), status: st };
        });
      } catch (e) {
        services = { error: "db-unavailable", detail: errorMessage(e) };
      }
    }

    const balances = d.client
      ? await Promise.all(signers.map(async (s) => {
          const r = await timed(() => d.client!.getBalance({ address: s.address }));
          return { service: s.service, address: s.address, ...(r.ok ? { balanceWei: r.value.toString() } : { error: r.error }) };
        }))
      : [];

    let bridge: unknown = deployed ? { error: "rpc-not-configured" } : null;
    const bridgeAddr = addressOf(d.deployments, "SableBridge");
    const ledgerAddr = addressOf(d.deployments, "ReserveLedger");
    if (d.client && bridgeAddr && ledgerAddr) {
      const c = d.client;
      const r = await timed(async () => {
        const [reserveHealthy, anyOverdue, paused, mintHeadroom, params, block] = await Promise.all([
          c.readContract({ address: ledgerAddr, abi: ReserveLedgerAbi, functionName: "reserveHealthy" }),
          c.readContract({ address: bridgeAddr, abi: SableBridgeAbi, functionName: "anyOverdue" }),
          c.readContract({ address: bridgeAddr, abi: SableBridgeAbi, functionName: "paused" }),
          c.readContract({ address: bridgeAddr, abi: SableBridgeAbi, functionName: "mintHeadroom" }),
          c.readContract({ address: bridgeAddr, abi: SableBridgeAbi, functionName: "params" }),
          c.getBlock(),
        ]);
        let overdueCount: number | null = null;
        if (d.db) {
          const deadline = Number(block.timestamp) - Number(params.payoutSlaSec);
          const [row] = await d.db
            .select({ n: sql<number>`count(*)::int` })
            .from(t.withdrawals)
            .where(and(eq(t.withdrawals.chainId, chain), eq(t.withdrawals.state, "pending"), lte(t.withdrawals.requestedAt, deadline)));
          overdueCount = row?.n ?? 0;
        }
        return { reserveHealthy, anyOverdue, overdueCount, paused, mintHeadroomSats: mintHeadroom.toString() };
      });
      bridge = r.ok ? r.value : { error: r.error };
    }

    const body = {
      // Bitcoin sources serve the bridge only: without a deployed bridge they are not needed for "ok".
      ok: rpc.every((x) => x.ok) && (!bridgeAddr || (coreV.ok && secondV.ok)) && !!db && (db as { ok: boolean }).ok,
      chainId: chain,
      contracts: deployed ? "deployed" : "not-deployed",
      rpc: rpc.length ? rpc : { error: "not-configured" },
      bitcoin: {
        needed: !!bridgeAddr,
        core: coreV,
        second: secondV,
        agree: coreV.ok && secondV.ok ? (coreV as { hash: string }).hash === (secondV as { hash: string }).hash : null,
      },
      db: db ?? { ok: false, error: "not-configured" },
      services,
      balances,
      bridge,
      at: new Date(now()).toISOString(),
    };
    statusCache = { at: now(), body };
    return body;
  });

  // ------------------------------------------------------------------------------------------ accounts
  app.get("/v1/accounts/:address", async (req, reply) => {
    const a = addr(req.params, reply);
    if (!a) return reply;
    const db = gate(reply);
    if (!db) return reply;
    try {
      // vault_accounts / vault_keys_used / retired_roots hold PqGuard state of both SableVault and SablePerps (margin)
      const guard = async (contract: "SableVault" | "SablePerps") => {
        const [acct] = await db.select().from(t.vaultAccounts).where(and(eq(t.vaultAccounts.chainId, chain), eq(t.vaultAccounts.contract, contract), eq(t.vaultAccounts.account, a)));
        let used: unknown[] = [];
        if (acct?.root) {
          used = await db.select().from(t.vaultKeysUsed).where(and(eq(t.vaultKeysUsed.chainId, chain), eq(t.vaultKeysUsed.contract, contract), eq(t.vaultKeysUsed.root, acct.root)));
        }
        const retired = await db.select().from(t.retiredRoots).where(and(eq(t.retiredRoots.chainId, chain), eq(t.retiredRoots.contract, contract), eq(t.retiredRoots.account, a)));
        return { acct: acct ?? null, used, retired };
      };
      const vault = await guard("SableVault");
      const perps = await guard("SablePerps");
      const roots = await db.select().from(t.announcedRoots).where(and(eq(t.announcedRoots.chainId, chain), eq(t.announcedRoots.account, a)));
      const movements = await db.select().from(t.vaultMovements).where(and(eq(t.vaultMovements.chainId, chain), eq(t.vaultMovements.account, a))).orderBy(desc(t.vaultMovements.key)).limit(200);
      const marginMovements = await db.select().from(t.marginMovements).where(and(eq(t.marginMovements.chainId, chain), eq(t.marginMovements.account, a))).orderBy(desc(t.marginMovements.blockNumber)).limit(200);
      return {
        address: a,
        vault: vault.acct,
        announcedRoots: roots,
        movements,
        keysUsed: vault.used,
        retiredRoots: vault.retired,
        margin: { account: perps.acct, keysUsed: perps.used, retiredRoots: perps.retired, movements: marginMovements },
      };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ bridge
  app.get("/v1/bridge/deposits/:address", async (req, reply) => {
    const a = addr(req.params, reply);
    if (!a) return reply;
    const db = gate(reply);
    if (!db) return reply;
    try {
      const [address] = await db.select().from(t.depositAddresses).where(and(eq(t.depositAddresses.chainId, chain), eq(t.depositAddresses.account, a)));
      const deposits = await db.select().from(t.btcDeposits).where(and(eq(t.btcDeposits.chainId, chain), eq(t.btcDeposits.account, a)));
      const payments = await db
        .select({ txid: t.btcPayments.txid, vout: t.btcPayments.vout, status: t.btcPayments.status, btcBlockHash: t.btcPayments.btcBlockHash, agreed: t.btcPayments.agreed, firstSeen: t.btcPayments.firstSeen })
        .from(t.btcPayments)
        .where(eq(t.btcPayments.account, a));
      return { address: a, depositAddress: address ?? null, deposits, observedPayments: payments };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  app.get("/v1/bridge/withdrawals/:address", async (req, reply) => {
    const a = addr(req.params, reply);
    if (!a) return reply;
    const db = gate(reply);
    if (!db) return reply;
    try {
      const rows = await db.select().from(t.withdrawals).where(and(eq(t.withdrawals.chainId, chain), eq(t.withdrawals.account, a))).orderBy(desc(t.withdrawals.withdrawalId));
      return { address: a, withdrawals: rows };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ reserves
  app.get("/v1/reserves", async (_req, reply) => {
    const db = gate(reply);
    if (!db) return reply;
    try {
      const [att] = await db.select().from(t.attestations).where(eq(t.attestations.chainId, chain)).orderBy(desc(t.attestations.attestationId)).limit(1);
      const scripts = await db.select().from(t.reserveScripts).where(eq(t.reserveScripts.chainId, chain));
      if (!att) return { attestation: null, snapshot: null, recomputed: null, reserveScripts: scripts, rootVersion: ROOT_VERSION };
      const [snap] = await db
        .select()
        .from(t.reserveSnapshots)
        .where(and(eq(t.reserveSnapshots.utxoSetRoot, att.utxoSetRoot), eq(t.reserveSnapshots.btcHeight, att.btcHeight)))
        .orderBy(desc(t.reserveSnapshots.id))
        .limit(1);
      const utxos = (snap?.utxos ?? null) as { txid: string; vout: number; valueSats: string; script: string; height?: number }[] | null;
      return {
        attestation: att,
        snapshot: snap ? { btcHeight: snap.btcHeight, btcBlockHash: snap.btcBlockHash, totalSats: snap.totalSats, utxoSetRoot: snap.utxoSetRoot, attestTx: snap.attestTx, utxos } : null,
        // recomputed here with the same code the web page and anyone else can run (docs/reserves-root.md)
        recomputed: utxos ? verifyAttestation(utxos, { totalSats: att.totalSats, utxoSetRoot: att.utxoSetRoot }) : null,
        reserveScripts: scripts,
        rootVersion: ROOT_VERSION,
      };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ markets
  app.get("/v1/markets", async (_req, reply) => {
    const db = gate(reply);
    if (!db) return reply;
    try {
      const rows = await db.select().from(t.markets).where(eq(t.markets.chainId, chain)).orderBy(asc(t.markets.marketId));
      const out = [];
      for (const m of rows) {
        const [round] = await db.select().from(t.oracleRounds).where(and(eq(t.oracleRounds.chainId, chain), eq(t.oracleRounds.marketId, m.marketId))).orderBy(desc(t.oracleRounds.updatedAt)).limit(1);
        const [fund] = await db.select().from(t.funding).where(and(eq(t.funding.chainId, chain), eq(t.funding.marketId, m.marketId))).orderBy(desc(t.funding.timestamp)).limit(1);
        out.push({ ...m, lastRound: round ?? null, lastFunding: fund ?? null });
      }
      return { markets: out };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  app.get("/v1/markets/:id/rounds", async (req, reply) => {
    const id = z.object({ id: z.string().regex(/^\d{1,9}$/) }).safeParse(req.params);
    const q = RoundsQuery.safeParse(req.query);
    if (!id.success) return reply.code(400).send({ error: "invalid-market" });
    if (!q.success) return reply.code(400).send({ error: "invalid-range" });
    const nowSec = Math.floor(now() / 1000);
    const to = q.data.to ? Number(q.data.to) : nowSec;
    const from = q.data.from ? Number(q.data.from) : to - 86_400;
    if (from > to) return reply.code(400).send({ error: "invalid-range" });
    const db = gate(reply);
    if (!db) return reply;
    try {
      const rows = await db
        .select({ roundId: t.oracleRounds.roundId, price: t.oracleRounds.price, updatedAt: t.oracleRounds.updatedAt, blockNumber: t.oracleRounds.blockNumber })
        .from(t.oracleRounds)
        .where(and(eq(t.oracleRounds.chainId, chain), eq(t.oracleRounds.marketId, Number(id.data.id)), gte(t.oracleRounds.updatedAt, from), lte(t.oracleRounds.updatedAt, to)))
        .orderBy(asc(t.oracleRounds.updatedAt))
        .limit(MAX_ROUNDS + 1);
      return { marketId: Number(id.data.id), from, to, truncated: rows.length > MAX_ROUNDS, rounds: rows.slice(0, MAX_ROUNDS) };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ positions
  app.get("/v1/positions/:address", async (req, reply) => {
    const a = addr(req.params, reply);
    if (!a) return reply;
    const db = gate(reply);
    if (!db) return reply;
    try {
      const positions = await db.select().from(t.positions).where(and(eq(t.positions.chainId, chain), eq(t.positions.account, a), sql`${t.positions.size} > 0`));
      const orders = await db.select().from(t.orders).where(and(eq(t.orders.chainId, chain), eq(t.orders.account, a))).orderBy(desc(t.orders.blockNumber)).limit(200);
      const liquidations = await db.select().from(t.liquidations).where(and(eq(t.liquidations.chainId, chain), eq(t.liquidations.account, a)));
      return { address: a, positions, orders, liquidations };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ pool
  app.get("/v1/pool", async (_req, reply) => {
    const db = gate(reply);
    if (!db) return reply;
    try {
      const totals = await db
        .select({ kind: t.poolFlows.kind, n: sql<number>`count(*)::int`, a: sql<string>`coalesce(sum(${t.poolFlows.amountA}),0)::text`, b: sql<string>`coalesce(sum(${t.poolFlows.amountB}),0)::text`, c: sql<string>`coalesce(sum(${t.poolFlows.amountC}),0)::text` })
        .from(t.poolFlows)
        .where(eq(t.poolFlows.chainId, chain))
        .groupBy(t.poolFlows.kind);
      const recent = await db.select().from(t.poolFlows).where(eq(t.poolFlows.chainId, chain)).orderBy(desc(t.poolFlows.blockTime)).limit(100);
      const queue = await db
        .select({ requestId: t.poolEpochs.requestId, shares: t.poolEpochs.shares, unlockTime: t.poolEpochs.unlockTime })
        .from(t.poolEpochs)
        .where(and(eq(t.poolEpochs.chainId, chain), eq(t.poolEpochs.state, "queued")))
        .orderBy(asc(t.poolEpochs.unlockTime));
      // realised history only (spec 7.6 /pool): sums of indexed events by kind, no projections
      return { realisedTotalsByKind: totals, recentFlows: recent, withdrawalQueue: queue };
    } catch (e) {
      return dbFail(reply, e);
    }
  });

  // ------------------------------------------------------------------------------------------ spot
  app.get("/v1/spot/quote", async (req, reply) => {
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const r = await quote(d.venues, { tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn }, d.quoteRpc);
    return reply.code(r.status).send(r.body);
  });

  // ------------------------------------------------------------------------------------------ BTC scan
  const scanCache = new Map<string, { at: number; body: unknown }>();
  app.get("/v1/scan/btc/:address", async (req, reply) => {
    if (!d.btcApiBase) return reply.code(503).send({ error: "not-configured" });
    const raw = String((req.params as { address?: string }).address ?? "");
    const v = validateAddress(raw, d.btcNetwork);
    if (!v.valid || raw.length > 100) return reply.code(400).send({ error: "invalid-btc-address" });
    const key = raw.trim();
    const hit = scanCache.get(key);
    if (hit && now() - hit.at < 60_000) return hit.body;
    const base = d.btcApiBase.replace(/\/+$/, "");
    try {
      const get = async (path: string) => {
        const res = await d.fetch(`${base}${path}`, { signal: AbortSignal.timeout(8_000) });
        if (!res.ok) throw new Error(`upstream ${res.status}`);
        return res.json();
      };
      const [info, utxo, txs] = await Promise.all([get(`/address/${key}`), get(`/address/${key}/utxo`), get(`/address/${key}/txs`)]);
      const body = { address: key, network: d.btcNetwork, source: new URL(base).host, info, utxo, txs, cachedForSec: 60 };
      if (scanCache.size > 2_000) scanCache.delete(scanCache.keys().next().value!);
      scanCache.set(key, { at: now(), body });
      return body;
    } catch (e) {
      d.log.warn("btc scan upstream failed", { err: errorMessage(e) });
      return reply.code(502).send({ error: "upstream-unavailable" });
    }
  });

  // ------------------------------------------------------------------------------------------ cancel relay
  app.post("/v1/relay/cancel", { config: { rateLimit: { max: Math.max(1, Math.min(10, d.rateLimitPerMin)), timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!deployed) return reply.code(503).send({ error: "not-deployed" });
    if (!d.relayerUrl) return reply.code(503).send({ error: "not-configured" });
    try {
      const res = await d.fetch(`${d.relayerUrl.replace(/\/+$/, "")}/relay/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req.body ?? null),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await res.json().catch(() => ({ error: "relayer-bad-response" }));
      return reply.code(res.status).send(body);
    } catch (e) {
      d.log.warn("relayer unreachable", { err: errorMessage(e) });
      return reply.code(502).send({ error: "relayer-unavailable" });
    }
  });

  return app;
}
