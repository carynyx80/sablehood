import { existsSync } from "node:fs";
import { chromium, defineConfig, devices, firefox, webkit, type Project } from "@playwright/test";

// Device matrix from section 17. Runs against a production build: `pnpm build && pnpm e2e`.
// Browsers that are not installed are handled explicitly rather than failing the run:
//  - iPhone 14 and iPad emulate their viewport, touch and user agent in Chromium when WebKit is missing;
//  - the desktop Firefox and WebKit projects are left out when those browsers are missing.
// The run prints which engine each project used (see e2e/global-setup.ts).

const has = (b: { executablePath(): string }) => {
  try {
    return existsSync(b.executablePath());
  } catch {
    return false;
  }
};
const HAS_WEBKIT = has(webkit);
const HAS_FIREFOX = has(firefox);
const HAS_CHROMIUM = has(chromium);

const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

const iphone = devices["iPhone 14"];
const pixel = devices["Pixel 7"];
const ipad = {
  viewport: { width: 810, height: 1080 },
  screen: { width: 810, height: 1080 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: devices["iPad (gen 7)"].userAgent,
};
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const projects: Project[] = [
  {
    name: "iphone-14",
    use: HAS_WEBKIT ? { ...iphone } : { ...iphone, browserName: "chromium", defaultBrowserType: "chromium" },
    metadata: { engine: HAS_WEBKIT ? "webkit" : "chromium (WebKit not installed)" },
  },
  { name: "pixel-7", use: { ...pixel }, metadata: { engine: "chromium" } },
  {
    name: "ipad",
    use: { ...ipad, browserName: HAS_WEBKIT ? "webkit" : "chromium" },
    metadata: { engine: HAS_WEBKIT ? "webkit" : "chromium (WebKit not installed)" },
  },
  { name: "desktop-chromium", use: { ...desktop, browserName: "chromium" }, metadata: { engine: "chromium" } },
];
if (HAS_FIREFOX) projects.push({ name: "desktop-firefox", use: { ...desktop, browserName: "firefox" }, metadata: { engine: "firefox" } });
if (HAS_WEBKIT) projects.push({ name: "desktop-webkit", use: { ...desktop, browserName: "webkit" }, metadata: { engine: "webkit" } });

const only = process.env.E2E_PROJECTS?.split(",").map((s) => s.trim());

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: BASE, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: HAS_CHROMIUM || HAS_WEBKIT || HAS_FIREFOX ? projects.filter((p) => !only || only.includes(p.name!)) : [],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `pnpm exec next start -p ${PORT}`,
        url: BASE,
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
