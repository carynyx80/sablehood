import { defineConfig, devices } from "@playwright/test";
import { WEB_PORT } from "./e2e-perps/env";

// Stage-3 flows against a local anvil with the real contracts (DeployLocalStack + DeployStage1 + DeployStage3).
// The specs share one chain, so they run in order on one worker. Run: `pnpm e2e:perps`.
export default defineConfig({
  testDir: "./e2e-perps",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/perps-results.json" }]],
  globalSetup: "./e2e-perps/global-setup.ts",
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop-chromium", use: { viewport: { width: 1440, height: 900 }, browserName: "chromium" }, testIgnore: /layout\.spec\.ts/ },
    { name: "pixel-7", use: { ...devices["Pixel 7"] }, testMatch: /layout\.spec\.ts/ },
  ],
});
