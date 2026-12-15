import { describe, expect, it } from "vitest";
import { type Abi } from "viem";
import { SableBridgeAbi, DepositRegistryAbi, ReserveLedgerAbi } from "@sablehood/abi";
import { IndexerEngine } from "../src/engine";
import { MemoryStore } from "../src/store";
import { createLogger } from "../src/kit/log";
import { FakeChain, eventLog } from "./fake-chain";

const BRIDGE = "0x00000000000000000000000000000000000000b1";
const REGISTRY = "0x00000000000000000000000000000000000000b2";
const LEDGER = "0x00000000000000000000000000000000000000b3";
const ALICE = "0x000000000000000000000000000000000000a11c";
const h = (c: string) => `0x${c.repeat(64)}` as `0x${string}`;
const silent = createLogger("test", { sink: () => undefined });

function setup(window = 64) {
  const chain = new FakeChain(5);
  const store = new MemoryStore();
  const engine = new IndexerEngine({
    chainId: 31337,
    store,
    chain,
    startBlock: 1,
    window,
    batchSize: 3,
    log: silent,
    contracts: [
      { name: "SableBridge", address: BRIDGE, abi: SableBridgeAbi as Abi },
      { name: "DepositRegistry", address: REGISTRY, abi: DepositRegistryAbi as Abi },
      { name: "ReserveLedger", address: LEDGER, abi: ReserveLedgerAbi as Abi },
    ],
  });
  return { chain, store, engine };
}

async function sync(engine: IndexerEngine) {
  for (let i = 0; i < 100; i++) {
    const r = await engine.step();
    if (!r.reorg && (r.to === undefined || r.to >= r.head)) return;
  }
  throw new Error("did not converge");
}

const withdrawal = (id: number, sats: number) =>
  eventLog(BRIDGE, SableBridgeAbi as Abi, "WithdrawalRequested", { id: BigInt(id), account: ALICE, script: "0x0014" + "11".repeat(20), sats: BigInt(sats), maxFeeSats: 1000n });
const paid = (id: number) => eventLog(BRIDGE, SableBridgeAbi as Abi, "WithdrawalPaid", { id: BigInt(id), txid: h("a"), vout: 1, paidSats: 49_000n });

describe("indexer engine", () => {
  it("indexes events into projections and is idempotent", async () => {
    const { chain, store, engine } = setup();
    chain.mine([eventLog(REGISTRY, DepositRegistryAbi as Abi, "AddressRequested", { account: ALICE, index: 0 })]);
    chain.mine([eventLog(REGISTRY, DepositRegistryAbi as Abi, "ScriptRegistered", { account: ALICE, index: 0, scriptHash: h("c") })]);
    chain.mine([withdrawal(1, 50_000)]);
    chain.mine([paid(1)]);
    await sync(engine);
    expect(store.rows("deposit_addresses")).toMatchObject([{ account: ALICE, idx: 0, scriptHash: h("c") }]);
    expect(store.rows("withdrawals")).toMatchObject([{ withdrawalId: 1, state: "paid", paidSats: 49_000 }]);
    // re-processing the same range (cursor reset) changes nothing: events are stored once, ops applied once
    const before = JSON.stringify([...store.tables]);
    await store.tx((t) => t.setState(31337, { cursorBlock: 0, cursorHash: null, headBlock: null }));
    await sync(engine);
    expect(JSON.stringify([...store.tables])).toBe(before);
    expect(store.events.size).toBe(4);
  });

  it("rolls back a reorg and replays surviving events for touched rows", async () => {
    const { chain, store, engine } = setup();
    chain.mine([withdrawal(1, 50_000)]); // block 6
    chain.mine([withdrawal(2, 70_000)]); // block 7
    const b8 = chain.mine([paid(1)]); // block 8: paid -> will be reorged away
    chain.mine([]); // 9
    await sync(engine);
    expect(store.rows("withdrawals").map((r) => r.state).sort()).toEqual(["paid", "pending"]);

    // reorg from block 8: the payout proof is dropped, a different event appears
    chain.reorg(b8, [[], [eventLog(LEDGER, ReserveLedgerAbi as Abi, "Attested", { id: 1n, btcHeight: 100n, blockHash: h("d"), totalSats: 5n, utxoSetRoot: h("e") })], []]);
    const r = await engine.step();
    expect(r.reorg).toMatchObject({ ancestor: 7, removedEvents: 1, deep: false });
    await sync(engine);
    const w = store.rows("withdrawals").sort((a, b) => Number(a.withdrawalId) - Number(b.withdrawalId));
    expect(w.map((x) => x.state)).toEqual(["pending", "pending"]); // withdrawal 1 replayed from its request
    expect(w[0]).toMatchObject({ paidTxid: null, sats: 50_000 });
    expect(store.rows("attestations")).toHaveLength(1);
    expect([...store.events.values()].some((e) => e.event === "WithdrawalPaid")).toBe(false);
  });

  it("does not regress rows untouched by the reorg when replaying", async () => {
    const { chain, store, engine } = setup();
    const rec = (id: number, txid: string, vout: number) =>
      eventLog(BRIDGE, SableBridgeAbi as Abi, "DepositRecorded", { id: BigInt(id), account: ALICE, txid: h(txid), vout, sats: 20_000n, blockHash: h("f") });
    chain.mine([rec(1, "1", 0)]); // 6
    chain.mine([eventLog(BRIDGE, SableBridgeAbi as Abi, "DepositQueued", { id: 1n, account: ALICE, sats: 20_000n, reason: 3 })]); // 7
    chain.mine([eventLog(BRIDGE, SableBridgeAbi as Abi, "QueuedDepositMinted", { id: 1n, account: ALICE, sats: 20_000n })]); // 8
    const b9 = chain.mine([rec(2, "2", 1)]); // 9
    await sync(engine);
    chain.reorg(b9, [[], []]);
    await sync(engine);
    expect(store.rows("btc_deposits")).toMatchObject([{ depositId: 1, state: "minted" }]);
  });

  it("maps Deposited (outpoint only) to the deposit row recorded in the same tx", async () => {
    const { chain, store, engine } = setup();
    const rec = eventLog(BRIDGE, SableBridgeAbi as Abi, "DepositRecorded", { id: 7n, account: ALICE, txid: h("9"), vout: 2, sats: 30_000n, blockHash: h("8") });
    const minted = eventLog(BRIDGE, SableBridgeAbi as Abi, "Deposited", { account: ALICE, txid: h("9"), vout: 2, sats: 30_000n, blockHash: h("8") });
    chain.mine([rec, { ...minted, transactionHash: rec.transactionHash }]);
    await sync(engine);
    expect(store.rows("btc_deposits")).toMatchObject([{ depositId: 7, state: "minted", txid: h("9") }]);
  });

  it("handles a reorg deeper than the stored window without crashing", async () => {
    const { chain, store, engine } = setup(2);
    for (let i = 0; i < 10; i++) chain.mine([withdrawal(i + 1, 30_000)]);
    await sync(engine);
    chain.reorg(3, Array.from({ length: 12 }, () => []));
    const r = await engine.step();
    expect(r.reorg?.deep).toBe(true);
    // keep going: the engine reprocesses from below the stored window
    await engine.reindex();
    await sync(engine);
    expect(store.rows("withdrawals")).toHaveLength(0);
  });

  it("reindex wipes and rebuilds from startBlock", async () => {
    const { chain, store, engine } = setup();
    chain.mine([withdrawal(1, 50_000)]);
    await sync(engine);
    await engine.reindex();
    expect(store.rows("withdrawals")).toHaveLength(0);
    await sync(engine);
    expect(store.rows("withdrawals")).toHaveLength(1);
  });
});
