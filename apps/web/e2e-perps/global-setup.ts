// Starts the local stage-3 stack, builds the web app against it (stage 3, chain 46630, both RPC URLs on the
// local node so the dual-read helper has two sources) and serves it. E2E_PERPS_SKIP_BUILD=1 reuses the
// last build in .next-perps (addresses are deterministic on a fresh anvil).
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STACK_DIR, STATE_FILE, WEB_PORT, ANVIL_PORT } from "./env";
import { startStack } from "./stack";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");

export default async function globalSetup() {
  rmSync(STACK_DIR, { recursive: true, force: true });
  mkdirSync(STACK_DIR, { recursive: true });
  const stack = await startStack({ port: ANVIL_PORT, outDir: STACK_DIR });
  const env = {
    ...process.env,
    NEXT_PUBLIC_STAGE: "3",
    NEXT_PUBLIC_CHAIN_ID: "46630",
    NEXT_PUBLIC_RPC_PRIMARY: stack.rpc,
    NEXT_PUBLIC_RPC_SECONDARY: stack.rpcAlt,
    NEXT_PUBLIC_TOKEN_ADDRESS: stack.tokenAddress,
    NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: "",
    DEPLOYMENTS_DIR: stack.deploymentsDir,
    MARKET_OVERRIDES_FILE: stack.marketOverridesFile,
    NEXT_DIST_DIR: ".next-perps",
    NEXT_TELEMETRY_DISABLED: "1",
  };
  let server: ChildProcess | null = null;
  try {
    if (process.env.E2E_PERPS_SKIP_BUILD !== "1") {
      execFileSync("node", ["scripts/bundle-deployments.mjs"], { cwd: webDir, env, stdio: "inherit" });
      execFileSync("pnpm", ["exec", "next", "build"], { cwd: webDir, env, stdio: "inherit" });
    }
    server = spawn("pnpm", ["exec", "next", "start", "-p", String(WEB_PORT)], { cwd: webDir, env, stdio: "ignore", detached: true });
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`http://localhost:${WEB_PORT}/status`);
        if (r.ok) break;
      } catch {
        // not up yet
      }
      if (i > 120) throw new Error("next start did not come up");
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) {
    stack.stop();
    if (server?.pid) process.kill(-server.pid);
    throw e;
  }
  writeFileSync(
    STATE_FILE,
    JSON.stringify({ rpc: stack.rpc, accounts: stack.accounts, addresses: stack.addresses, feeds: stack.feeds, tokenAddress: stack.tokenAddress }, null, 2),
  );
  return async () => {
    if (server?.pid) {
      try {
        process.kill(-server.pid);
      } catch {
        // already gone
      }
    }
    stack.stop();
  };
}
