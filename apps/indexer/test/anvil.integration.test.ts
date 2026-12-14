// Integration: anvil + packages/contracts/script/DeployLocalStack.s.sol + the real indexer engine and
// Postgres store. Emits bridge events (address request/registration, headers, reserve script, attestation,
// deposit proof + mint, withdrawal), indexes them, checks rows, then reorgs anvil (evm_revert) and checks
// the rollback. Database: TEST_DATABASE_URL (a DISPOSABLE Postgres; tables are truncated) or in-process
// PGlite. Skipped when Foundry (anvil + forge) is not installed. No private keys: anvil's unlocked
// accounts sign via eth_sendTransaction.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, sha256 as viemSha256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { foundry } from "viem/chains";
import { and, eq, sql } from "drizzle-orm";
import { BtcHeaderRelayAbi, DepositRegistryAbi, ReserveLedgerAbi, SableBridgeAbi, SableSatsAbi, parseDeployments, type Deployments } from "@sablehood/abi";
import { bytesToHex, concatBytes, encodeVarint, hexToBytes, merkleProof, merkleRoot, sha256d, u32LE } from "@sablehood/btc";
import { utxoSetRoot } from "../../reserves/src/root";
import { migrateDb, openPglite, openPostgres, type DbHandle } from "../src/db";
import { PgStore } from "../src/pg-store";
import { IndexerEngine } from "../src/engine";
import { viemChainSource } from "../src/chain";
import { indexedContracts } from "../src/contracts";
import { createLogger } from "../src/kit/log";
import * as t from "../src/schema";

const here = dirname(fileURLToPath(import.meta.url));
const contractsDir = resolve(here, "../../../packages/contracts");
const foundryBin = [process.env.FOUNDRY_BIN, join(process.env.HOME ?? "/root", ".foundry/bin"), "/root/.foundry/bin"].find((d) => d && existsSync(join(d, "anvil")));
const hasFoundry = !!foundryBin && existsSync(join(contractsDir, "out"));

const REGTEST_BITS = 0x207fffff;
const TARGET = 0x7fffffn << (8n * (0x20n - 3n));
const le64 = (v: bigint) => Uint8Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
const toBig = (internal: Uint8Array) => BigInt("0x" + bytesToHex(Uint8Array.from(internal).reverse()));

function mineHeader(prev: Uint8Array, root: Uint8Array, time: number) {
  for (let nonce = 0; ; nonce++) {
    const h = concatBytes(u32LE(0x20000000), prev, root, u32LE(time), u32LE(REGTEST_BITS), u32LE(nonce));
    const hash = sha256d(h);
    if (toBig(hash) <= TARGET) return { header: h, hash };
  }
}

function depositTx(script: Uint8Array, value: bigint) {
  const raw = concatBytes(
    u32LE(2), encodeVarint(1), sha256d(Uint8Array.of(7)), u32LE(0), encodeVarint(0), u32LE(0xffffffff),
    encodeVarint(1), le64(value), encodeVarint(script.length), script, u32LE(0),
  );
  return { raw, txid: sha256d(raw) };
}

describe.skipIf(!hasFoundry)("indexer against anvil + DeployLocalStack", () => {
  let anvil: ChildProcess;
  let url: string;
  let client: PublicClient;
  let h: DbHandle;
  let deployments: Deployments;
  let engine: IndexerEngine;
  const log = createLogger("it", { level: "error" });

  const syncAll = async () => {
    let last;
    for (let i = 0; i < 50; i++) {
      last = await engine.step();
      if (last.to === undefined || last.to >= last.head) break;
    }
    return last!;
  };

  beforeAll(async () => {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    url = `http://127.0.0.1:${port}`;
    anvil = spawn(join(foundryBin!, "anvil"), ["--port", String(port), "--silent"], { stdio: "ignore" });
    client = createPublicClient({ chain: foundry, transport: http(url) });
    for (let i = 0; ; i++) {
      try {
        await client.getBlockNumber();
        break;
      } catch {
        if (i > 50) throw new Error("anvil did not start");
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const [deployer] = (await client.request({ method: "eth_accounts" as never })) as Address[];
    execFileSync(join(foundryBin!, "forge"), ["script", "script/DeployLocalStack.s.sol", "--rpc-url", url, "--broadcast", "--unlocked", "--sender", deployer!, "--offline", "--slow"], {
      cwd: contractsDir,
      stdio: "pipe",
      env: { ...process.env, PATH: `${foundryBin}:${process.env.PATH}` },
    });
    const run = JSON.parse(readFileSync(join(contractsDir, "broadcast/DeployLocalStack.s.sol/31337/run-latest.json"), "utf8"));
    const contracts: Record<string, { address: string; deployTx: string; block: number }> = {};
    for (const tx of run.transactions as { hash: string; contractName: string; contractAddress: string; transactionType: string }[]) {
      if (tx.transactionType !== "CREATE") continue;
      const receipt = (run.receipts as { transactionHash: string; blockNumber: string }[]).find((r) => r.transactionHash === tx.hash)!;
      contracts[tx.contractName] = { address: tx.contractAddress, deployTx: tx.hash, block: Number(receipt.blockNumber) };
    }
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: contractsDir }).toString().trim();
    deployments = parseDeployments({ chainId: 31337, commit, compiler: { version: "0.8.26", optimizer: true, runs: 10000, viaIR: false, evmVersion: "cancun" }, contracts }, 31337);

    h = process.env.TEST_DATABASE_URL ? openPostgres(process.env.TEST_DATABASE_URL) : await openPglite();
    await migrateDb(h);
    if (h.kind === "postgres") {
      const tables = Object.values(t).filter((x) => typeof x === "object" && x && Symbol.for("drizzle:Name") in x).map((x) => (x as Record<symbol, string>)[Symbol.for("drizzle:Name")]);
      await h.db.execute(sql.raw(`truncate ${tables.map((n) => `"${n}"`).join(", ")}`));
    }
    const { contracts: indexed } = indexedContracts(deployments);
    engine = new IndexerEngine({ chainId: 31337, store: new PgStore(h.db), chain: viemChainSource(client), contracts: indexed, startBlock: 0, batchSize: 50, log });
  }, 180_000);

  afterAll(async () => {
    anvil?.kill();
    await h?.close();
  });

  it("indexes the bridge lifecycle into Postgres and rolls back an anvil reorg", async () => {
    const [operator, alice] = (await client.request({ method: "eth_accounts" as never })) as Address[];
    const wallet = createWalletClient({ chain: foundry, transport: http(url) });
    const a = (n: string) => deployments.contracts[n]!.address as Address;
    const send = async (account: Address, p: Parameters<typeof wallet.writeContract>[0]) => {
      const hash = await wallet.writeContract({ ...p, account } as never);
      const r = await client.waitForTransactionReceipt({ hash });
      expect(r.status).toBe("success");
    };

    // deposit address: request + operator registration
    const witnessScriptHash = viemSha256(toHex("integration witness script")) as Hex;
    const depositScript = concatBytes(Uint8Array.of(0x00, 0x20), hexToBytes(witnessScriptHash));
    await send(alice!, { address: a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "requestAddress" } as never);
    await send(operator!, { address: a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "registerScript", args: [alice!, 0, witnessScriptHash] } as never);
    await send(operator!, { address: a("ReserveLedger"), abi: ReserveLedgerAbi, functionName: "addReserveScript", args: [toHex(depositScript), "integration test descriptor"] } as never);

    // Bitcoin: a block with the deposit, then 5 more (6 confirmations), submitted to the relay
    const relay = a("BtcHeaderRelay");
    let prev = hexToBytes((await client.readContract({ address: relay, abi: BtcHeaderRelayAbi, functionName: "bestTip" })) as Hex);
    const startHeight = Number(await client.readContract({ address: relay, abi: BtcHeaderRelayAbi, functionName: "bestHeight" }));
    const now = Number((await client.getBlock()).timestamp);
    const value = 1_000_000n;
    const tx = depositTx(depositScript, value);
    const fillers = [sha256d(Uint8Array.of(1)), sha256d(Uint8Array.of(2))];
    const ids = [fillers[0]!, tx.txid, fillers[1]!];
    const headers: Uint8Array[] = [];
    let depositBlock: Uint8Array | null = null;
    for (let i = 0; i < 6; i++) {
      const root = i === 0 ? merkleRoot(ids) : sha256d(u32LE(1000 + i));
      const m = mineHeader(prev, root, now - 3600 + i * 600);
      headers.push(m.header);
      if (i === 0) depositBlock = m.hash;
      prev = m.hash;
    }
    await send(operator!, { address: relay, abi: BtcHeaderRelayAbi, functionName: "submitHeaders", args: [toHex(concatBytes(...headers))] } as never);
    const depositHeight = startHeight + 1;

    // reserves attestation (root per docs/reserves-root.md) at the deposit block (6 confirmations)
    const display = bytesToHex(Uint8Array.from(tx.txid).reverse());
    const root = utxoSetRoot([{ txid: display, vout: 0, valueSats: value, script: bytesToHex(depositScript) }]);
    await send(operator!, { address: a("ReserveLedger"), abi: ReserveLedgerAbi, functionName: "attest", args: [BigInt(depositHeight), toHex(depositBlock!), value, root] } as never);

    // prove the deposit (mints), then withdraw part of it
    await send(operator!, {
      address: a("SableBridge"), abi: SableBridgeAbi, functionName: "proveDeposit",
      args: [toHex(depositBlock!), toHex(tx.raw), merkleProof(ids, 1).map((p) => toHex(p)), 1n, 0],
    } as never);
    expect(await client.readContract({ address: a("SableSats"), abi: SableSatsAbi, functionName: "balanceOf", args: [alice!] })).toBe(value);
    const snapshot = (await client.request({ method: "evm_snapshot" as never })) as Hex;
    const payTo = toHex(concatBytes(Uint8Array.of(0x00, 0x14), new Uint8Array(20).fill(0xab)));
    await send(alice!, { address: a("SableBridge"), abi: SableBridgeAbi, functionName: "requestWithdrawal", args: [payTo, 400_000n, 2_000n] } as never);

    // index and check rows
    await syncAll();
    const al = alice!.toLowerCase();
    const [addr] = await h.db.select().from(t.depositAddresses).where(eq(t.depositAddresses.account, al));
    expect(addr?.scriptHash).toBe(witnessScriptHash.toLowerCase());
    const deposits = await h.db.select().from(t.btcDeposits).where(eq(t.btcDeposits.account, al));
    expect(deposits).toHaveLength(1);
    expect(deposits[0]).toMatchObject({ txid: toHex(tx.txid), vout: 0, state: "minted" });
    const [att] = await h.db.select().from(t.attestations).where(eq(t.attestations.chainId, 31337));
    expect(att).toMatchObject({ btcHeight: depositHeight, utxoSetRoot: root, totalSats: value.toString() });
    expect(await h.db.select().from(t.reserveScripts)).toHaveLength(1);
    const [tip] = await h.db.select().from(t.relayTip);
    expect(tip?.height).toBe(startHeight + 6);
    let ws = await h.db.select().from(t.withdrawals).where(and(eq(t.withdrawals.chainId, 31337), eq(t.withdrawals.account, al)));
    expect(ws).toHaveLength(1);
    expect(ws[0]).toMatchObject({ withdrawalId: 1, sats: 400_000, maxFeeSats: 2_000, state: "pending", script: payTo });

    // reorg: drop the withdrawal block and replace it with two empty blocks
    await client.request({ method: "evm_revert" as never, params: [snapshot] as never });
    await client.request({ method: "anvil_mine" as never, params: ["0x2"] as never });
    const r = await engine.step();
    expect(r.reorg).toBeDefined();
    await syncAll();
    ws = await h.db.select().from(t.withdrawals).where(eq(t.withdrawals.account, al));
    expect(ws).toHaveLength(0);
    // rows from before the fork point survive
    expect(await h.db.select().from(t.btcDeposits).where(eq(t.btcDeposits.account, al))).toHaveLength(1);
    expect(await h.db.select().from(t.attestations)).toHaveLength(1);
  }, 120_000);
});
