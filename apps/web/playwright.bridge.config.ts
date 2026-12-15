import { defineConfig, devices } from "@playwright/test";

// Stage-2 bridge e2e against a local anvil chain (DeployLocalStack), the real api service and a stage-2
// production build of this app. e2e-bridge/stack.ts starts and stops everything; see docs/phases/web-bridge.md.
// The chain flow is one serial story on desktop Chromium; the phone project runs the layout checks.
// No wallet keys exist anywhere: the browser gets a test-only EIP-1193 provider (injected by the spec)
// that forwards to anvil, whose unlocked accounts sign.
export const BRIDGE_PORT = Number(process.env.E2E_BRIDGE_PORT ?? 3471);

export default defineConfig({
  testDir: "./e2e-bridge",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/bridge-results.json" }]],
  globalSetup: "./e2e-bridge/stack.ts",
  globalTeardown: "./e2e-bridge/teardown.ts",
  use: { baseURL: `http://localhost:${BRIDGE_PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop-chromium", use: { viewport: { width: 1440, height: 900 }, browserName: "chromium" }, testMatch: /flow\.spec\.ts/ },
    { name: "pixel-7", use: { ...devices["Pixel 7"] }, testMatch: /layout\.spec\.ts/, dependencies: ["desktop-chromium"] },
  ],
});
