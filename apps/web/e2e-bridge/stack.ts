// Global setup for the bridge e2e: anvil + DeployLocalStack (forge, --offline, unlocked accounts), the api
// service (apps/api, no database), and a stage-2 production build of the web app served by `next start`.
// The deployed state is moved to an anvil running with the testnet id, because the app only accepts
// configured chain ids; the deployments file and custody record live in a temporary directory and never in
// the repository. Custody keys are the public KAT xpubs from kat/btc.json.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FullConfig } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
export const WEB = resolve(here, "..");
export const ROOT = resolve(WEB, "../..");
const CONTRACTS = join(ROOT, "packages/contracts");
export const STATE_FILE = join(WEB, "test-results", "bridge-stack.json");

export const CHAIN_ID = 46630;
const ANVIL_PORT = Number(process.env.E2E_ANVIL_PORT ?? 18645);
const API_PORT = Number(process.env.E2E_API_PORT ?? 18646);
const WEB_PORT = Number(process.env.E2E_BRIDGE_PORT ?? 3471);
const DIST = ".next/e2e-bridge";

export interface StackState {
  rpc: string;
  rpcAlt: string;
  api: string;
  web: string;
  pids: number[];
  deploymentsDir: string;
  contracts: Record<string, { address: `0x${string}`; deployTx: `0x${string}`; block: number }>;
  xpubs: [string, string, string];
}

function foundryBin(): string {
  const dir = [process.env.FOUNDRY_BIN, join(process.env.HOME ?? "/root", ".foundry/bin"), "/root/.foundry/bin"].find((d) => d && existsSync(join(d, "anvil")));
  if (!dir) throw new Error("bridge e2e needs Foundry (anvil, forge): set FOUNDRY_BIN or install to ~/.foundry/bin");
  return dir;
}

async function waitFor(url: string, init: RequestInit | undefined, what: string, ms = 120_000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(url, init);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - t0 > ms) throw new Error(`${what} did not start at ${url}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const rpc = async (url: string, method: string, params: unknown[] = []) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};

function spawnLogged(cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; log: string }): ChildProcess {
  mkdirSync(dirname(opts.log), { recursive: true });
  const out = openSync(opts.log, "a");
  // own process group, so teardown can stop the whole tree (pnpm -> next)
  const p = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", out, out], detached: true });
  p.unref();
  return p;
}

/** Refuse to start on a port something else already serves (another checkout's stack would be tested instead). */
async function assertFree(port: number) {
  const busy = await new Promise<boolean>((res) => {
    const sock = connect({ port, host: "127.0.0.1" });
    sock.once("connect", () => (sock.destroy(), res(true)));
    sock.once("error", () => res(false));
  });
  if (busy) throw new Error(`port ${port} is already in use; set E2E_ANVIL_PORT / E2E_API_PORT / E2E_BRIDGE_PORT`);
}

export default async function globalSetup(_config: FullConfig) {
  for (const p of [ANVIL_PORT, API_PORT, WEB_PORT]) await assertFree(p);
  const bin = foundryBin();
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const logs = join(WEB, "test-results", "bridge-logs");
  mkdirSync(logs, { recursive: true });
  const rpcUrl = `http://127.0.0.1:${ANVIL_PORT}`;

  // 1. chain: deploy on a 31337 anvil (DeployLocalStack refuses any other id), then move the state to an
  //    anvil with the testnet id so its unlocked signers sign for the id the app is built for
  const ping = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) };
  const deployAnvil = spawnLogged(join(bin, "anvil"), ["--port", String(ANVIL_PORT), "--chain-id", "31337"], { cwd: WEB, env, log: join(logs, "anvil-deploy.log") });
  await waitFor(rpcUrl, ping, "anvil", 30_000);
  const [deployer] = (await rpc(rpcUrl, "eth_accounts")) as string[];
  // incremental: a no-op when the contracts are unchanged since the last build
  execFileSync(join(bin, "forge"), ["build", "--offline"], { cwd: CONTRACTS, env, stdio: "inherit" });
  execFileSync(join(bin, "forge"), ["script", "script/DeployLocalStack.s.sol", "--rpc-url", rpcUrl, "--broadcast", "--unlocked", "--sender", deployer!, "--offline", "--slow"], {
    cwd: CONTRACTS,
    env,
    stdio: "pipe",
  });
  const run = JSON.parse(readFileSync(join(CONTRACTS, "broadcast/DeployLocalStack.s.sol/31337/run-latest.json"), "utf8"));
  const contracts: StackState["contracts"] = {};
  for (const tx of run.transactions as { hash: `0x${string}`; contractName: string; contractAddress: `0x${string}`; transactionType: string }[]) {
    if (tx.transactionType !== "CREATE") continue;
    const receipt = (run.receipts as { transactionHash: string; blockNumber: string }[]).find((r) => r.transactionHash === tx.hash)!;
    contracts[tx.contractName] = { address: tx.contractAddress, deployTx: tx.hash, block: Number(receipt.blockNumber) };
  }
  const stateDir = mkdtempSync(join(tmpdir(), "bridge-e2e-chain-"));
  const dump = (await rpc(rpcUrl, "anvil_dumpState")) as string;
  const stateFile = join(stateDir, "state.json");
  let bytes = Buffer.from(dump.slice(2), "hex");
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
  writeFileSync(stateFile, bytes);
  process.kill(-deployAnvil.pid!, "SIGTERM");
  for (let i = 0; i < 100 && (await fetch(rpcUrl, ping).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const anvil = spawnLogged(join(bin, "anvil"), ["--port", String(ANVIL_PORT), "--chain-id", String(CHAIN_ID), "--load-state", stateFile], { cwd: WEB, env, log: join(logs, "anvil.log") });
  await waitFor(rpcUrl, ping, "anvil (testnet id)", 30_000);
  if (Number(await rpc(rpcUrl, "eth_chainId")) !== CHAIN_ID) throw new Error("anvil did not take the testnet chain id");

  // 2. deployments file with the public custody record (KAT xpubs)
  const kat = JSON.parse(readFileSync(join(ROOT, "kat/btc.json"), "utf8"));
  const xpubs = kat.addresses.depositXpubs as [string, string, string];
  const deploymentsDir = mkdtempSync(join(tmpdir(), "bridge-e2e-deployments-"));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim();
  const file = {
    chainId: CHAIN_ID,
    commit,
    compiler: { version: "0.8.26", optimizer: true, runs: 10000, viaIR: false, evmVersion: "cancun" },
    contracts,
    custody: { threshold: 2, xpubs, roles: ["Test signer A (e2e)", "Test signer B (e2e)", "Test signer C (e2e)"] },
  };
  const deploymentsJson = join(deploymentsDir, `${CHAIN_ID}.json`);
  writeFileSync(deploymentsJson, JSON.stringify(file, null, 2));

  // 3. api (no database: data routes answer 503 db-unavailable, /v1/status reads the chain)
  if (!existsSync(join(ROOT, "apps/api/dist/main.js")))
    execFileSync("pnpm", ["--filter", "@sablehood/api...", "run", "--if-present", "build"], { cwd: ROOT, env, stdio: "inherit" });
  const apiUrl = `http://127.0.0.1:${API_PORT}`;
  const webUrl = `http://localhost:${WEB_PORT}`;
  const api = spawnLogged(process.execPath, [join(ROOT, "apps/api/dist/main.js")], {
    cwd: ROOT,
    env: { ...env, CHAIN_ID: String(CHAIN_ID), CORS_ORIGIN: webUrl, RPC_ARCHIVE_URL: rpcUrl, DEPLOYMENTS_JSON: deploymentsJson, PORT: String(API_PORT), RATE_LIMIT_PER_MIN: "100000", BTC_NETWORK: "regtest", LOG_LEVEL: "error" },
    log: join(logs, "api.log"),
  });
  await waitFor(`${apiUrl}/healthz`, undefined, "api", 30_000);

  // 4. web: stage-2 production build pointed at anvil and the api (rebuilt only when its inputs change)
  const webEnv = {
    ...env,
    NEXT_PUBLIC_STAGE: "2",
    NEXT_PUBLIC_CHAIN_ID: String(CHAIN_ID),
    NEXT_PUBLIC_RPC_PRIMARY: rpcUrl,
    NEXT_PUBLIC_RPC_SECONDARY: `http://localhost:${ANVIL_PORT}`,
    NEXT_PUBLIC_API_URL: apiUrl,
    NEXT_PUBLIC_BTC_NETWORK: "regtest",
    NEXT_PUBLIC_SITE_URL: webUrl,
    DEPLOYMENTS_DIR: deploymentsDir,
    NEXT_DIST_DIR: DIST,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  const stamp = createHash("sha256")
    .update(JSON.stringify({ contracts, xpubs, rpcUrl, apiUrl, webUrl }))
    .update(execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }))
    .update(execFileSync("git", ["status", "--porcelain", "--", "apps/web/src", "packages/config/src"], { cwd: ROOT }))
    .digest("hex");
  const stampFile = join(WEB, DIST, "e2e-bridge-stamp");
  if (process.env.E2E_BRIDGE_REBUILD === "1" || !existsSync(stampFile) || readFileSync(stampFile, "utf8") !== stamp) {
    // next build rewrites tsconfig.json and next-env.d.ts for a custom distDir; keep the committed files as they are
    const keep = ["tsconfig.json", "next-env.d.ts"].map((f) => [join(WEB, f), readFileSync(join(WEB, f), "utf8")] as const);
    try {
      execFileSync("pnpm", ["build"], { cwd: WEB, env: webEnv, stdio: "inherit" });
    } finally {
      for (const [f, text] of keep) writeFileSync(f, text);
    }
    writeFileSync(stampFile, stamp);
  }
  rmSync(stateDir, { recursive: true, force: true });
  // the repo's own generated deployments go back to what is committed (none here)
  execFileSync(process.execPath, [join(WEB, "scripts/bundle-deployments.mjs")], { cwd: WEB, env: process.env, stdio: "pipe" });
  const web = spawnLogged("pnpm", ["exec", "next", "start", "-p", String(WEB_PORT)], { cwd: WEB, env: webEnv, log: join(logs, "web.log") });
  await waitFor(`${webUrl}/bridge`, undefined, "web", 60_000);

  const state: StackState = { rpc: rpcUrl, rpcAlt: `http://localhost:${ANVIL_PORT}`, api: apiUrl, web: webUrl, pids: [anvil.pid!, api.pid!, web.pid!], deploymentsDir, contracts, xpubs };
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}
