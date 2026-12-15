// Local stage-3 stack for the perps e2e suite (test harness only; never part of the web bundle).
//
//   anvil (chain 31337) -> DeployLocalStack (bridge, SableSats) -> DeployStage1 (WotsVerifier, ...)
//   -> test feeds from packages/contracts/test/perps/mocks -> DeployStage3 (perps, pool, oracle, risk config,
//   markets listed by the broadcaster-governor) -> real sats minted through the bridge (regtest-difficulty
//   Bitcoin headers, deposit proofs and a reserve attestation) -> SableToken + SableStaking
//   -> anvil_setChainId(46630) so the web build targets a configured chain.
//
// No private keys: anvil's unlocked accounts sign through eth_sendTransaction.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  http,
  sha256 as viemSha256,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { foundry } from "viem/chains";
import { utxoSetRoot } from "../../reserves/src/root";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../../..");
export const contractsDir = join(repoRoot, "packages/contracts");
export const foundryBin =
  [process.env.FOUNDRY_BIN, join(process.env.HOME ?? "/root", ".foundry/bin"), "/root/.foundry/bin"].find(
    (d) => d && existsSync(join(d, "anvil")),
  ) ?? null;

export const E2E_CHAIN_ID = 46630;
/** Seconds since Monday 00:00 UTC (SableOracle calendar convention). */
const weekSecond = (t: number) => (t + 3 * 86_400) % (7 * 86_400);

// ------------------------------------------------------------------ Bitcoin (regtest difficulty)

const sha256d = (b: Uint8Array) =>
  new Uint8Array(createHash("sha256").update(createHash("sha256").update(b).digest()).digest());
const cat = (...xs: Uint8Array[]) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const u32le = (v: number) => Uint8Array.from([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
const u64le = (v: bigint) => Uint8Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
const hexBytes = (h: string) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ""), "hex"));
const REGTEST_BITS = 0x207fffff;
const TARGET = 0x7fffffn << (8n * (0x20n - 3n));
const asNumber = (internal: Uint8Array) => BigInt("0x" + Buffer.from(Uint8Array.from(internal).reverse()).toString("hex"));

function mineHeader(prev: Uint8Array, root: Uint8Array, time: number) {
  for (let nonce = 0; ; nonce++) {
    const h = cat(u32le(0x20000000), prev, root, u32le(time), u32le(REGTEST_BITS), u32le(nonce));
    const hash = sha256d(h);
    if (asNumber(hash) <= TARGET) return { header: h, hash };
  }
}

function depositTx(script: Uint8Array, value: bigint, salt: number) {
  const raw = cat(
    u32le(2), Uint8Array.of(1), sha256d(Uint8Array.of(salt)), u32le(0), Uint8Array.of(0), u32le(0xffffffff),
    Uint8Array.of(1), u64le(value), Uint8Array.of(script.length), script, u32le(0),
  );
  return { raw, txid: sha256d(raw) };
}

function merkleLevels(ids: Uint8Array[]): Uint8Array[][] {
  const levels = [ids];
  while (levels[levels.length - 1]!.length > 1) {
    const l = levels[levels.length - 1]!;
    const next: Uint8Array[] = [];
    for (let i = 0; i < l.length; i += 2) next.push(sha256d(cat(l[i]!, l[i + 1] ?? l[i]!)));
    levels.push(next);
  }
  return levels;
}
const merkleRoot = (ids: Uint8Array[]) => merkleLevels(ids).at(-1)![0]!;
function merkleProof(ids: Uint8Array[], index: number): Uint8Array[] {
  const proof: Uint8Array[] = [];
  let i = index;
  for (const l of merkleLevels(ids).slice(0, -1)) {
    proof.push(l[i ^ 1] ?? l[i]!);
    i >>= 1;
  }
  return proof;
}

// ------------------------------------------------------------------ helpers

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex } {
  const j = JSON.parse(readFileSync(join(contractsDir, "out", file, `${name}.json`), "utf8"));
  return { abi: j.abi as Abi, bytecode: j.bytecode.object as Hex };
}

function forgeScript(script: string, rpc: string, sender: Address, env: Record<string, string>) {
  execFileSync(
    join(foundryBin!, "forge"),
    ["script", script, "--rpc-url", rpc, "--broadcast", "--unlocked", "--sender", sender, "--offline", "--slow"],
    { cwd: contractsDir, stdio: "pipe", env: { ...process.env, ...env, PATH: `${foundryBin}:${process.env.PATH}` } },
  );
}

export interface StackAccounts {
  deployer: Address;
  trader: Address;
  lp: Address;
  keeper: Address;
  keyed: Address;
  staker: Address;
}

export interface Stack {
  rpc: string;
  rpcAlt: string;
  anvil: ChildProcess;
  accounts: StackAccounts;
  addresses: Record<string, Address>;
  feeds: { btc: Address; btcSecondary: Address; stock: Address; sequencer: Address };
  tokenAddress: Address;
  deploymentsDir: string;
  marketOverridesFile: string;
  stop(): void;
}

export interface StackOptions {
  port: number;
  outDir: string;
}

/** Starts anvil, deploys everything and writes the web build inputs into `outDir`. */
export async function startStack({ port, outDir }: StackOptions): Promise<Stack> {
  if (!foundryBin) throw new Error("Foundry (anvil + forge) not found; set FOUNDRY_BIN");
  const rpc = `http://127.0.0.1:${port}`;
  const anvil = spawn(join(foundryBin, "anvil"), ["--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
  const stop = () => {
    if (!anvil.killed) anvil.kill();
  };
  try {
    const client = createPublicClient({ chain: foundry, transport: http(rpc) }) as PublicClient;
    for (let i = 0; ; i++) {
      try {
        await client.getBlockNumber();
        break;
      } catch {
        if (i > 100) throw new Error("anvil did not start");
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const accounts = (await client.request({ method: "eth_accounts" as never })) as Address[];
    const [deployer, trader, lp, keeper, keyed, staker] = accounts as [Address, Address, Address, Address, Address, Address];
    const wallet = createWalletClient({ chain: foundry, transport: http(rpc) });

    if (!existsSync(join(contractsDir, "out"))) {
      execFileSync(join(foundryBin, "forge"), ["build", "--offline"], { cwd: contractsDir, stdio: "pipe" });
    }
    mkdirSync(join(repoRoot, "deployments"), { recursive: true });

    // stage 2 bridge stack, stage 1 verifier
    forgeScript("script/DeployLocalStack.s.sol", rpc, deployer, {});
    const run = JSON.parse(readFileSync(join(contractsDir, "broadcast/DeployLocalStack.s.sol/31337/run-latest.json"), "utf8"));
    const addresses: Record<string, Address> = {};
    for (const tx of run.transactions as { contractName: string; contractAddress: Address; transactionType: string }[]) {
      if (tx.transactionType === "CREATE") addresses[tx.contractName] = tx.contractAddress;
    }
    const stage1File = join(repoRoot, "deployments/31337.e2e-stage1.local.json");
    forgeScript("script/DeployStage1.s.sol", rpc, deployer, {
      ROUTER_ADMIN: deployer,
      VAULT_OWNER: deployer,
      DEPLOYMENTS_FILE: "../../deployments/31337.e2e-stage1.local.json",
    });
    Object.assign(addresses, readContracts(stage1File));

    // test feeds (packages/contracts/test/perps/mocks/MockAggregator.sol)
    const feed = artifact("MockAggregator.sol", "MockAggregator");
    const deploy = async (decimals: number) => {
      const hash = await wallet.deployContract({ account: deployer, abi: feed.abi, bytecode: feed.bytecode, args: [decimals] } as never);
      const r = await client.waitForTransactionReceipt({ hash });
      return r.contractAddress!;
    };
    const feeds = { btc: await deploy(8), btcSecondary: await deploy(8), stock: await deploy(8), sequencer: await deploy(0) };
    const now = Number((await client.getBlock()).timestamp);
    const send = async (account: Address, p: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }) => {
      const hash = await wallet.writeContract({ ...p, account, chain: null } as never);
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`${p.functionName} reverted`);
      return r;
    };
    await send(deployer, { address: feeds.sequencer, abi: feed.abi, functionName: "pushAt", args: [0n, BigInt(now - 2 * 86_400)] });
    await pushPrices(wallet, client, deployer, feeds, feed.abi, { btc: 100_000n * 10n ** 8n, stock: 250n * 10n ** 8n });

    // stage 3: two markets; the stock market trades in a one-minute weekly session far from now (closed)
    const closedStart = weekSecond(now + 3 * 86_400);
    const risk = (i: number, p: Record<string, string>) =>
      Object.fromEntries(Object.entries(p).map(([k, v]) => [`M${i}_${k}`, v]));
    const common = {
      MAX_DEVIATION_BPS: "100", MAX_MOVE_BPS: "1000", MAX_CLOSE_STALENESS_SEC: "3600", HEARTBEAT_SEC: "3600",
      BTC_HEARTBEAT_SEC: "3600", GRACE_SEC: "600", GAP_BAND_BPS: "500", PER_BLOCK_NOTIONAL_CAP_SATS: "1000000000",
    };
    const stage3File = join(repoRoot, "deployments/31337.e2e-stage3.local.json");
    forgeScript("script/DeployStage3.s.sol", rpc, deployer, {
      SATS: addresses.SableSats!,
      WOTS_VERIFIER: addresses.WotsVerifier!,
      SEQUENCER_FEED: feeds.sequencer,
      GOVERNOR: deployer,
      FEE_RECIPIENT: deployer,
      MIN_EXECUTION_FEE: "1000",
      LP_NAME: "Pool Share",
      LP_SYMBOL: "sLP",
      DEPLOYMENTS_FILE: "../../deployments/31337.e2e-stage3.local.json",
      MARKET_COUNT: "2",
      CALENDAR_IDS: "1",
      CAL1_STARTS: String(closedStart),
      CAL1_ENDS: String(closedStart + 60),
      ...risk(0, {
        ...common, NAME: "BTC-USD", KIND: "inverse", PRIMARY_FEED: feeds.btc, SECONDARY_FEED: feeds.btcSecondary,
        CALENDAR_ID: "0", FEE_BPS: "6", MAX_LEVERAGE_X: "20", MMR_BPS: "100", SKEW_SCALE: String(10n ** 26n),
        OI_CAP_LONG: String(10n ** 25n), OI_CAP_SHORT: String(10n ** 25n), MIN_SIZE: String(10n ** 18n),
      }),
      ...risk(1, {
        ...common, NAME: "TSLA-BTC", KIND: "linear", PRIMARY_FEED: feeds.stock, SINGLE_SOURCE: "true",
        BTC_FEED: feeds.btc, BTC_SECONDARY_FEED: feeds.btcSecondary, MULTIPLIER_MODE: "none", CALENDAR_ID: "1",
        FEE_BPS: "10", MAX_LEVERAGE_X: "5", MMR_BPS: "500", SKEW_SCALE: String(10n ** 24n),
        OI_CAP_LONG: String(10n ** 24n), OI_CAP_SHORT: String(10n ** 24n), MIN_SIZE: String(10n ** 16n),
      }),
    });
    Object.assign(addresses, readContracts(stage3File));

    // sats through the bridge: one Bitcoin block with a deposit for each funded account
    await mintSats(wallet, client, send, addresses, deployer, [
      { account: trader, sats: 5_000_000n },
      { account: lp, sats: 5_000_000n },
      { account: keyed, sats: 2_000_000n },
      { account: deployer, sats: 1_000_000n },
    ]);

    // token side: SableToken (whole supply to the deployer) and SableStaking(token, sats)
    const tokenArt = artifact("SableToken.sol", "SableToken");
    const tHash = await wallet.deployContract({
      account: deployer, abi: tokenArt.abi, bytecode: tokenArt.bytecode, args: ["Test Stake Token", "TST", 10n ** 24n, deployer],
    } as never);
    const tokenAddress = (await client.waitForTransactionReceipt({ hash: tHash })).contractAddress!;
    const stakingArt = artifact("SableStaking.sol", "SableStaking");
    const sHash = await wallet.deployContract({
      account: deployer, abi: stakingArt.abi, bytecode: stakingArt.bytecode, args: [tokenAddress, addresses.SableSats!],
    } as never);
    addresses.SableStaking = (await client.waitForTransactionReceipt({ hash: sHash })).contractAddress!;
    addresses.SableToken = tokenAddress;
    await send(deployer, { address: tokenAddress, abi: tokenArt.abi, functionName: "transfer", args: [staker, 10n ** 21n] });

    // the web build targets the configured testnet id
    await client.request({ method: "anvil_setChainId" as never, params: [E2E_CHAIN_ID] as never });
    // anvil's local signer keeps chain id 31337 after the switch; impersonated senders need no signature
    await client.request({ method: "anvil_autoImpersonateAccount" as never, params: [true] as never });

    const deploymentsDir = join(outDir, "deployments");
    mkdirSync(deploymentsDir, { recursive: true });
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot }).toString().trim();
    writeFileSync(
      join(deploymentsDir, `${E2E_CHAIN_ID}.json`),
      JSON.stringify({ chainId: E2E_CHAIN_ID, gitCommit: commit, contracts: addresses }, null, 2),
    );
    const asOf = new Date(now * 1000).toISOString().slice(0, 10);
    const sourced = (value: Address) => ({ value, sourceUrl: "e2e-perps/stack.ts", asOf, verified: true });
    const marketOverridesFile = join(outDir, "markets.json");
    writeFileSync(
      marketOverridesFile,
      JSON.stringify(
        {
          [E2E_CHAIN_ID]: [
            { id: "BTC-USD", kind: "inverse", primaryFeed: sourced(feeds.btc), secondaryFeed: sourced(feeds.btcSecondary), marketHours: false, enabled: true },
            { id: "TSLA-BTC", kind: "linear", primaryFeed: null, secondaryFeed: null, marketHours: true, enabled: false },
          ],
        },
        null,
        2,
      ),
    );
    return {
      rpc,
      rpcAlt: `http://localhost:${port}`,
      anvil,
      accounts: { deployer, trader, lp, keeper, keyed, staker },
      addresses,
      feeds,
      tokenAddress,
      deploymentsDir,
      marketOverridesFile,
      stop,
    };
  } catch (e) {
    stop();
    throw e;
  }
}

function readContracts(file: string): Record<string, Address> {
  const j = JSON.parse(readFileSync(file, "utf8"));
  const out: Record<string, Address> = {};
  for (const [k, v] of Object.entries(j.contracts as Record<string, string | { address: string }>)) {
    out[k] = (typeof v === "string" ? v : v.address) as Address;
  }
  return out;
}

/** Pushes a fresh round to the BTC (both sources) and stock feeds at the current chain time. */
export async function pushPrices(
  wallet: WalletClient,
  client: PublicClient,
  from: Address,
  feeds: { btc: Address; btcSecondary: Address; stock: Address },
  abi: Abi,
  p: { btc: bigint; stock: bigint },
) {
  for (const [address, answer] of [
    [feeds.btc, p.btc],
    [feeds.btcSecondary, p.btc],
    [feeds.stock, p.stock],
  ] as const) {
    const hash = await wallet.writeContract({ address, abi, functionName: "push", args: [answer], account: from, chain: null } as never);
    await client.waitForTransactionReceipt({ hash });
  }
}

type Send = (account: Address, p: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }) => Promise<unknown>;

async function mintSats(
  _wallet: WalletClient,
  client: PublicClient,
  send: Send,
  a: Record<string, Address>,
  operator: Address,
  deposits: { account: Address; sats: bigint }[],
) {
  const reg = artifact("DepositRegistry.sol", "DepositRegistry").abi;
  const ledger = artifact("ReserveLedger.sol", "ReserveLedger").abi;
  const relay = artifact("BtcHeaderRelay.sol", "BtcHeaderRelay").abi;
  const bridge = artifact("SableBridge.sol", "SableBridge").abi;
  const txs = [];
  for (const [i, d] of deposits.entries()) {
    const wsh = viemSha256(toHex(`e2e witness script ${i}`)) as Hex;
    const script = cat(Uint8Array.of(0x00, 0x20), hexBytes(wsh));
    await send(d.account, { address: a.DepositRegistry!, abi: reg, functionName: "requestAddress" });
    await send(operator, { address: a.DepositRegistry!, abi: reg, functionName: "registerScript", args: [d.account, i, wsh] });
    await send(operator, { address: a.ReserveLedger!, abi: ledger, functionName: "addReserveScript", args: [toHex(script), `e2e reserve script ${i}`] });
    txs.push({ ...d, script, ...depositTx(script, d.sats, 40 + i) });
  }
  let prev = hexBytes((await client.readContract({ address: a.BtcHeaderRelay!, abi: relay, functionName: "bestTip" })) as Hex);
  const startHeight = Number(await client.readContract({ address: a.BtcHeaderRelay!, abi: relay, functionName: "bestHeight" }));
  const now = Number((await client.getBlock()).timestamp);
  const ids = [sha256d(Uint8Array.of(1)), ...txs.map((t) => t.txid)];
  const headers: Uint8Array[] = [];
  let depositBlock: Uint8Array | null = null;
  for (let i = 0; i < 6; i++) {
    const root = i === 0 ? merkleRoot(ids) : sha256d(u32le(5000 + i));
    const m = mineHeader(prev, root, now - 3600 + i * 600);
    headers.push(m.header);
    if (i === 0) depositBlock = m.hash;
    prev = m.hash;
  }
  await send(operator, { address: a.BtcHeaderRelay!, abi: relay, functionName: "submitHeaders", args: [toHex(cat(...headers))] });
  const total = txs.reduce((n, t) => n + t.sats, 0n);
  const root = utxoSetRoot(
    txs.map((t) => ({ txid: Buffer.from(Uint8Array.from(t.txid).reverse()).toString("hex"), vout: 0, valueSats: t.sats, script: Buffer.from(t.script).toString("hex") })),
  );
  // the mint bucket refills over time: move the chain a day ahead so every deposit mints at once
  await client.request({ method: "evm_increaseTime" as never, params: [86_400] as never });
  await client.request({ method: "anvil_mine" as never, params: ["0x1"] as never });
  await send(operator, { address: a.ReserveLedger!, abi: ledger, functionName: "attest", args: [BigInt(startHeight + 1), toHex(depositBlock!), total, root] });
  for (const [i, t] of txs.entries()) {
    await send(operator, {
      address: a.SableBridge!, abi: bridge, functionName: "proveDeposit",
      args: [toHex(depositBlock!), toHex(t.raw), merkleProof(ids, i + 1).map((p) => toHex(p)), BigInt(i + 1), 0],
    });
  }
}
