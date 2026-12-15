// The Postgres store must behave like the in-memory one. Runs against PGlite (in-process Postgres) with the
// committed migrations; set TEST_DATABASE_URL to run the same checks against a real server.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Abi } from "viem";
import { SableBridgeAbi } from "@sablehood/abi";
import { IndexerEngine } from "../src/engine";
import { PgStore } from "../src/pg-store";
import { migrateDb, openPglite, openPostgres, type DbHandle } from "../src/db";
import { withdrawals, chainEvents, btcDeposits } from "../src/schema";
import { createLogger } from "../src/kit/log";
import { FakeChain, eventLog } from "./fake-chain";
import { sql } from "drizzle-orm";

const BRIDGE = "0x00000000000000000000000000000000000000b1";
const ALICE = "0x000000000000000000000000000000000000a11c";
const h = (c: string) => `0x${c.repeat(64)}` as `0x${string}`;

let handle: DbHandle;
beforeAll(async () => {
  handle = process.env.TEST_DATABASE_URL ? openPostgres(process.env.TEST_DATABASE_URL) : await openPglite();
  if (handle.kind === "postgres") await handle.db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`);
  await migrateDb(handle);
});
afterAll(async () => handle?.close());

describe(`PgStore (${process.env.TEST_DATABASE_URL ? "postgres" : "pglite"})`, () => {
  it("indexes, dedupes and rolls back like the memory store", async () => {
    const chain = new FakeChain(2);
    const engine = new IndexerEngine({
      chainId: 31337, store: new PgStore(handle.db), chain, startBlock: 1, batchSize: 2,
      log: createLogger("test", { sink: () => undefined }),
      contracts: [{ name: "SableBridge", address: BRIDGE, abi: SableBridgeAbi as Abi }],
    });
    const ev = (name: string, args: Record<string, unknown>) => eventLog(BRIDGE, SableBridgeAbi as Abi, name, args);
    chain.mine([ev("WithdrawalRequested", { id: 1n, account: ALICE, script: "0x0014" + "11".repeat(20), sats: 50_000n, maxFeeSats: 500n })]);
    const rec = ev("DepositRecorded", { id: 3n, account: ALICE, txid: h("9"), vout: 2, sats: 30_000n, blockHash: h("8") });
    chain.mine([rec, { ...ev("Deposited", { account: ALICE, txid: h("9"), vout: 2, sats: 30_000n, blockHash: h("8") }), transactionHash: rec.transactionHash, logIndex: 1 }]);
    const reorgAt = chain.mine([ev("WithdrawalPaid", { id: 1n, txid: h("a"), vout: 0, paidSats: 49_500n })]);
    const run = async () => {
      for (let i = 0; i < 50; i++) {
        const r = await engine.step();
        if (!r.reorg && (r.to === undefined || r.to >= r.head)) return;
      }
    };
    await run();
    expect(await handle.db.select().from(withdrawals)).toMatchObject([{ state: "paid", paidSats: 49_500 }]);
    expect(await handle.db.select().from(btcDeposits)).toMatchObject([{ depositId: 3, state: "minted" }]);

    chain.reorg(reorgAt, [[], []]);
    await run();
    expect(await handle.db.select().from(withdrawals)).toMatchObject([{ state: "pending", paidTxid: null }]);
    expect((await handle.db.select().from(chainEvents)).map((e) => e.event).sort()).toEqual(["DepositRecorded", "Deposited", "WithdrawalRequested"]);

    await engine.reindex();
    expect(await handle.db.select().from(withdrawals)).toHaveLength(0);
    await run();
    expect(await handle.db.select().from(withdrawals)).toHaveLength(1);
  });
});
