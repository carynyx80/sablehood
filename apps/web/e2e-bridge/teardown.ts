import { existsSync, readFileSync, rmSync } from "node:fs";
import { STATE_FILE, type StackState } from "./stack";

export default async function globalTeardown() {
  if (!existsSync(STATE_FILE)) return;
  const s = JSON.parse(readFileSync(STATE_FILE, "utf8")) as StackState;
  for (const pid of s.pids) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  rmSync(s.deploymentsDir, { recursive: true, force: true });
  rmSync(STATE_FILE, { force: true });
}
