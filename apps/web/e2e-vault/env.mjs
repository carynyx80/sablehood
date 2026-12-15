// Shared settings for the live vault e2e (stack.mjs and the specs).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = join(WEB, "..", "..");
export const CHAIN_ID = 46630;
export const ANVIL_PORT = Number(process.env.E2E_ANVIL_PORT ?? 8671);
export const ANVIL_URL = `http://127.0.0.1:${ANVIL_PORT}`;
export const WEB_PORT = Number(process.env.E2E_VAULT_PORT ?? 3271);
export const DEPLOY_DIR = join(REPO, "deployments", "e2e");
