// Projections against the final (generated) ABIs: coverage of every PqGuard / SableVault / SablePerps event,
// handler names and argument names checked against the ABIs, and the SablePerps lifecycle end to end.
import { describe, expect, it } from "vitest";
import { type Abi, type AbiEvent, type AbiParameter } from "viem";
import * as abis from "@sablehood/abi";
import { PqGuardAbi, SablePerpsAbi, SableVaultAbi } from "@sablehood/abi";
import { IndexerEngine } from "../src/engine";
import { MemoryStore } from "../src/store";
import { HANDLERS, UNPROJECTED, project, type DecodedEvent } from "../src/projections";
import { abiFor, indexedContracts } from "../src/contracts";
import { createLogger } from "../src/kit/log";
import { FakeChain, eventLog } from "./fake-chain";

const silent = createLogger("test", { sink: () => undefined });
const VAULT = "0x00000000000000000000000000000000000000c1";
const PERPS = "0x00000000000000000000000000000000000000c2";
const ALICE = "0x000000000000000000000000000000000000a11c";
const KEEPER = "0x000000000000000000000000000000000000beef";
const h = (c: string) => `0x${c.repeat(64)}` as `0x${string}`;

const events = (abi: readonly unknown[]) => (abi as AbiEvent[]).filter((x) => x.type === "event");

/** Deterministic sample value for an ABI parameter (small numbers so safe-integer columns accept them). */
function sample(p: AbiParameter, i: number): unknown {
  const t = p.type;
  if (t === "tuple") return Object.fromEntries((p as unknown as { components: AbiParameter[] }).components.map((c, j) => [c.name!, sample(c, i + j)]));
  if (t.endsWith("[]")) return [sample({ ...p, type: t.slice(0, -2) } as AbiParameter, i)];
  if (t === "address") return `0x${(i + 1).toString(16).padStart(40, "0")}`;
  if (t === "bool") return true; // ExitCancelled(wasPending=false) writes nothing, so sample the branch that writes
  if (t === "string") return `s${i}`;
  if (t === "bytes") return "0x0014" + "ab".repeat(20);
  if (t.startsWith("bytes")) return `0x${(i + 1).toString(16).padStart(2, "0").repeat(Number(t.slice(5)))}`;
  if (t.startsWith("uint")) return BigInt(i + 1);
  if (t.startsWith("int")) return -BigInt(i + 1);
  throw new Error(`no sample for ${t}`);
}

function decodeAll(name: string, abi: Abi): DecodedEvent[] {
  const engine = new IndexerEngine({ chainId: 1, store: new MemoryStore(), chain: new FakeChain(0), contracts: [{ name, address: PERPS, abi }], startBlock: 1, log: silent });
  return events(abi).map((e) => {
    const args = Object.fromEntries(e.inputs.map((p, i) => [p.name!, sample(p, i)]));
    const l = eventLog(PERPS, abi, e.name, args);
    const d = engine.decode({ ...l, blockNumber: 7, blockHash: h("7") }, 1_700_000_014);
    if (!d || d.event !== e.name) throw new Error(`${name}.${e.name} did not decode`);
    return d;
  });
}

describe("projection coverage against the generated ABIs", () => {
  it("indexes only generated ABIs (no provisional ones)", () => {
    for (const name of Object.keys(HANDLERS)) expect(abiFor(name), name).not.toBeNull();
    expect(Object.keys(abis).some((k) => k.startsWith("Pending"))).toBe(false);
  });

  it("every handler names an event of its contract's ABI", () => {
    for (const [name, handlers] of Object.entries(HANDLERS)) {
      const names = new Set(events(abiFor(name)!).map((e) => e.name));
      for (const ev of Object.keys(handlers)) expect(names.has(ev), `${name}.${ev}`).toBe(true);
    }
  });

  it("every PqGuard, SableVault and SablePerps event is projected or listed as unprojected with a reason", () => {
    const cases: [string, readonly unknown[]][] = [["SableVault", SableVaultAbi], ["SablePerps", SablePerpsAbi], ["SableVault", PqGuardAbi], ["SablePerps", PqGuardAbi]];
    for (const [contract, abi] of cases) {
      for (const e of events(abi)) {
        const handled = !!HANDLERS[contract]![e.name] || !!UNPROJECTED[contract]?.[e.name];
        expect(handled, `${contract}.${e.name}`).toBe(true);
      }
    }
  });

  it("handlers read only arguments the events carry (no undefined / NaN values in any row)", async () => {
    const ctx = { findKey: async () => "k" };
    for (const name of Object.keys(HANDLERS)) {
      for (const ev of decodeAll(name, abiFor(name)!)) {
        if (!HANDLERS[name]![ev.event]) continue;
        const ops = await project(ev, ctx);
        expect(ops.length, `${name}.${ev.event}`).toBeGreaterThan(0);
        for (const op of ops) {
          const values = Object.values(op.kind === "upsert" ? op.row : op.patch);
          for (const v of values) {
            expect(v, `${name}.${ev.event} -> ${op.table}`).not.toBe(undefined);
            expect(v, `${name}.${ev.event} -> ${op.table}`).not.toBe("undefined");
            if (typeof v === "number") expect(Number.isNaN(v), `${name}.${ev.event} -> ${op.table}`).toBe(false);
          }
        }
      }
    }
  });

  it("follows deployed contracts by name", () => {
    const d = { chainId: 1, commit: "abcdef0", compiler: { version: "0.8.26", optimizer: true, runs: 1, viaIR: false, evmVersion: "cancun" }, contracts: { SablePerps: { address: PERPS, deployTx: h("1"), block: 1 }, SablePerpsViews: { address: VAULT, deployTx: h("2"), block: 1 } } };
    expect(indexedContracts(d as never).map((c) => c.name)).toEqual(["SablePerps"]);
    expect(indexedContracts(null)).toEqual([]);
  });
});

describe("SablePerps and SableVault projections", () => {
  function setup() {
    const chain = new FakeChain(1);
    const store = new MemoryStore();
    const engine = new IndexerEngine({
      chainId: 31337, store, chain, startBlock: 1, batchSize: 50, log: silent,
      contracts: [
        { name: "SableVault", address: VAULT, abi: SableVaultAbi as Abi },
        { name: "SablePerps", address: PERPS, abi: SablePerpsAbi as Abi },
      ],
    });
    const sync = async () => {
      for (let i = 0; i < 50; i++) {
        const r = await engine.step();
        if (!r.reorg && (r.to === undefined || r.to >= r.head)) return;
      }
      throw new Error("did not converge");
    };
    const p = (name: string, args: Record<string, unknown>) => eventLog(PERPS, SablePerpsAbi as Abi, name, args);
    const v = (name: string, args: Record<string, unknown>) => eventLog(VAULT, SableVaultAbi as Abi, name, args);
    return { chain, store, sync, p, v };
  }

  it("orders: request -> executed by a keeper, request -> cancelled with a reason", async () => {
    const { chain, store, sync, p } = setup();
    const req = (id: bigint) => p("OrderRequested", { id, account: ALICE, market: 2n, kind: 0, isLong: true, sizeDelta: 10n ** 18n, collateralDelta: 5_000n, acceptablePrice: 123n, executionFee: 300n });
    const b1 = chain.mine([req(1n), req(2n)]);
    chain.mine([p("OrderExecuted", { id: 1n, keeper: KEEPER, price: 120n }), p("OrderCancelled", { id: 2n, by: KEEPER, reason: 2 })]);
    await sync();
    const rows = store.rows("orders").sort((a, b) => Number(a.orderId) - Number(b.orderId));
    expect(rows[0]).toMatchObject({ orderId: "1", marketId: 2, kind: 0, isLong: true, executionFee: "300", requestTime: chain.blocks[b1]!.time, state: "executed", execPrice: "120", settledBy: KEEPER });
    expect(rows[1]).toMatchObject({ orderId: "2", state: "cancelled", cancelReason: 2, settledBy: KEEPER, execPrice: null });
  });

  it("positions: opened -> increased -> settled -> decreased -> closed, with a history row per event", async () => {
    const { chain, store, sync, p } = setup();
    const base = { account: ALICE, market: 1n };
    chain.mine([p("PositionOpened", { ...base, isLong: false, size: 100n, entry: 50n, collateral: 1_000n, reserve: 9_000n, fee: 7n })]);
    await sync();
    expect(store.rows("positions")).toMatchObject([{ account: ALICE, marketId: 1, isLong: false, size: "100", entryPrice: "50", collateral: "1000", reserve: "9000", state: "open" }]);
    chain.mine([p("PositionSettled", { ...base, funding: -3n, borrow: 2n })]);
    chain.mine([
      p("PositionIncreased", { ...base, sizeDelta: 50n, price: 56n, size: 150n, entry: 52n, collateral: 1_500n, reserve: 13_500n, fee: 4n }),
    ]);
    chain.mine([p("PositionDecreased", { ...base, sizeDelta: 30n, price: 49n, pnl: -12n, fee: 1n, payout: 100n, size: 120n, collateral: 1_300n, reserve: 10_800n })]);
    await sync();
    expect(store.rows("positions")).toMatchObject([{ isLong: false, size: "120", entryPrice: "52", collateral: "1300", reserve: "10800", state: "open" }]);
    chain.mine([p("PositionClosed", { ...base, price: 48n, pnl: 20n, fee: 1n, payout: 1_310n })]);
    await sync();
    expect(store.rows("positions")).toMatchObject([{ size: "0", collateral: "0", reserve: "0", state: "closed" }]);
    const hist = store.rows("position_events").sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber));
    expect(hist.map((r) => r.kind)).toEqual(["opened", "settled", "increased", "decreased", "closed"]);
    expect(hist[1]).toMatchObject({ funding: "-3", borrow: "2", size: null });
    expect(hist[3]).toMatchObject({ pnl: "-12", payout: "100", sizeDelta: "30" });
  });

  it("liquidation marks the position and records the split; funding rows carry both indices", async () => {
    const { chain, store, sync, p } = setup();
    const base = { account: ALICE, market: 3n };
    chain.mine([p("PositionOpened", { ...base, isLong: true, size: 10n, entry: 5n, collateral: 100n, reserve: 900n, fee: 1n })]);
    const fb = chain.mine([
      p("FundingUpdated", { market: 3n, rate: -5n, fundingIndex: -40n, borrowIndex: 77n }),
      p("FundingShortfall", { ...base, shortfall: 9n, covered: 9n }),
      p("Liquidated", { ...base, liquidator: KEEPER, price: 4n, size: 10n, pnl: -95n, liquidatorReward: 3n, toPool: 2n, badDebt: 0n }),
      p("FundingToPool", { amount: 11n }),
    ]);
    await sync();
    expect(store.rows("positions")).toMatchObject([{ size: "0", state: "liquidated" }]);
    expect(store.rows("liquidations")).toMatchObject([{ liquidator: KEEPER, price: "4", size: "10", pnl: "-95", liquidatorReward: "3", toPool: "2", badDebt: "0" }]);
    expect(store.rows("funding")).toMatchObject([{ marketId: 3, rate: "-5", fundingIndex: "-40", borrowIndex: "77", timestamp: chain.blocks[fb]!.time }]);
    expect(store.rows("position_events").map((r) => r.kind).sort()).toEqual(["funding-shortfall", "liquidated", "opened"]);
    expect(store.events.size).toBe(5); // FundingToPool is stored, not projected
  });

  it("keeps vault and margin accounts apart and records margin movements and retired roots", async () => {
    const { chain, store, sync, p, v } = setup();
    chain.mine([v("RootSet", { account: ALICE, root: h("1") }), p("RootSet", { account: ALICE, root: h("2") })]);
    chain.mine([
      p("CollateralDeposited", { account: ALICE, amount: 500n }),
      p("CollateralWithdrawn", { account: ALICE, to: KEEPER, amount: 100n, withKey: true, leaf: 3 }),
      p("KeyUsed", { root: h("2"), leaf: 3, action: 1 }),
      p("RootRotated", { account: ALICE, oldRoot: h("2"), newRoot: h("3") }),
      p("RootRetired", { account: ALICE, root: h("2") }),
    ]);
    chain.mine([
      p("ExitRequested", { account: ALICE, nonce: 1n, to: KEEPER, unlockAt: 10n, expiresAt: 20n }),
      p("RootRetired", { account: ALICE, root: h("3") }),
      p("ExitExecuted", { account: ALICE, nonce: 1n, to: KEEPER }),
      p("ExitPayout", { account: ALICE, to: KEEPER, amount: 400n, ok: true }),
      v("SurplusSwept", { token: KEEPER, to: KEEPER, amount: 9n }),
    ]);
    await sync();
    const accounts = store.rows("vault_accounts").sort((a, b) => String(a.contract).localeCompare(String(b.contract)));
    expect(accounts).toMatchObject([
      { contract: "SablePerps", account: ALICE, root: null, closed: true, exitState: "executed" },
      { contract: "SableVault", account: ALICE, root: h("1") },
    ]);
    expect(store.rows("retired_roots").map((r) => [r.contract, r.root]).sort()).toEqual([["SablePerps", h("2")], ["SablePerps", h("3")]]);
    expect(store.rows("vault_keys_used")).toMatchObject([{ contract: "SablePerps", root: h("2"), leaf: 3, action: 1 }]);
    const mm = store.rows("margin_movements").sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || String(a.kind).localeCompare(String(b.kind)));
    expect(mm).toMatchObject([
      { kind: "deposit", amount: "500", to: null, withKey: null },
      { kind: "withdraw", amount: "100", to: KEEPER, withKey: true, leaf: 3 },
      { kind: "exit-payout", amount: "400", ok: true },
    ]);
    expect(store.rows("vault_movements")).toMatchObject([{ kind: "surplus-sweep", account: "0x0000000000000000000000000000000000000000", amount: "9" }]);
  });
});
