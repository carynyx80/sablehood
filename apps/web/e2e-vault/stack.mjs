// Local stack for the live vault e2e (Playwright webServer command):
//   1. anvil on E2E_ANVIL_PORT with chain id 46630, so the app's testnet config applies;
//   2. the stage-1 contracts deployed by packages/contracts/script/DeployStage1.s.sol from anvil's unlocked
//      account 0 (no private key is used or stored), written to deployments/e2e/46630.json;
//   3. a production build of the web app pointed at both local RPC URLs and that deployment directory;
//   4. `next start` on E2E_VAULT_PORT. SIGTERM / SIGINT stop next and anvil.
// Set E2E_SKIP_BUILD=1 to reuse the last build (the anvil state is always fresh, so addresses must not change:
// they do not, because the same account deploys the same contracts in the same order).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ANVIL_PORT, ANVIL_URL, CHAIN_ID, DEPLOY_DIR, REPO, WEB, WEB_PORT } from "./env.mjs";

const foundry = process.env.FOUNDRY_BIN ?? "/root/.foundry/bin";
const PATH = `${foundry}:${process.env.PATH}`;
const children = [];
const stop = () => {
  for (const c of children) if (!c.killed) c.kill("SIGTERM");
};
process.on("SIGTERM", () => (stop(), process.exit(0)));
process.on("SIGINT", () => (stop(), process.exit(0)));
process.on("exit", stop);

async function rpc(method, params = []) {
  const r = await fetch(ANVIL_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

const anvil = spawn(join(foundry, "anvil"), ["--port", String(ANVIL_PORT), "--chain-id", String(CHAIN_ID), "--silent"], { stdio: "inherit", env: { ...process.env, PATH } });
children.push(anvil);
for (let i = 0; ; i++) {
  try {
    await rpc("eth_chainId");
    break;
  } catch (e) {
    if (i > 100) throw e;
    await new Promise((r) => setTimeout(r, 100));
  }
}
const [deployer, routerAdmin, vaultOwner] = await rpc("eth_accounts");

mkdirSync(DEPLOY_DIR, { recursive: true });
const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout.trim();
const forge = spawnSync(
  join(foundry, "forge"),
  ["script", "script/DeployStage1.s.sol", "--offline", "--rpc-url", ANVIL_URL, "--broadcast", "--slow", "--unlocked", "--sender", deployer],
  {
    cwd: join(REPO, "packages/contracts"),
    stdio: "inherit",
    env: { ...process.env, PATH, ROUTER_ADMIN: routerAdmin, VAULT_OWNER: vaultOwner, GIT_COMMIT: commit, DEPLOYMENTS_FILE: `../../deployments/e2e/${CHAIN_ID}.json` },
  },
);
if (forge.status !== 0) throw new Error("forge deploy failed");
const dep = JSON.parse(readFileSync(join(DEPLOY_DIR, `${CHAIN_ID}.json`), "utf8"));
console.log(`[stack] deployed ${Object.keys(dep.contracts).join(", ")} on anvil ${ANVIL_URL}`);

const env = {
  ...process.env,
  NEXT_PUBLIC_CHAIN_ID: String(CHAIN_ID),
  NEXT_PUBLIC_RPC_PRIMARY: `http://127.0.0.1:${ANVIL_PORT}`,
  NEXT_PUBLIC_RPC_SECONDARY: `http://localhost:${ANVIL_PORT}`,
  NEXT_PUBLIC_STAGE: "1",
  DEPLOYMENTS_DIR: DEPLOY_DIR,
};
if (process.env.E2E_SKIP_BUILD !== "1") {
  const b = spawnSync("pnpm", ["build"], { cwd: WEB, stdio: "inherit", env });
  if (b.status !== 0) throw new Error("web build failed");
}
const next = spawn("pnpm", ["exec", "next", "start", "-p", String(WEB_PORT)], { cwd: WEB, stdio: "inherit", env });
children.push(next);
next.on("exit", (code) => (stop(), process.exit(code ?? 0)));
