import { tmpdir } from "node:os";
import { join } from "node:path";

export const ANVIL_PORT = Number(process.env.E2E_PERPS_ANVIL_PORT ?? 28545);
export const WEB_PORT = Number(process.env.E2E_PERPS_PORT ?? 3200);
export const STACK_DIR = join(tmpdir(), "sablehood-perps-e2e");
export const STATE_FILE = join(STACK_DIR, "state.json");
