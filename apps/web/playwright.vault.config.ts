import { defineConfig } from "@playwright/test";
import { WEB_PORT } from "./e2e-vault/env.mjs";

// Live vault e2e: anvil + DeployStage1 + a build pointed at them (see e2e-vault/stack.mjs).
// One worker: the specs share one chain and one of them moves its clock.
const BASE = `http://localhost:${WEB_PORT}`;

export default defineConfig({
  testDir: "./e2e-vault",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/vault-results.json" }]],
  use: { baseURL: BASE, trace: "retain-on-failure", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 }, browserName: "chromium", acceptDownloads: true },
  projects: [{ name: "desktop-chromium" }],
  webServer: { command: "node e2e-vault/stack.mjs", url: BASE, reuseExistingServer: false, timeout: 900_000, stdout: "pipe" },
});
