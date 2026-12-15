import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

/** Mark the intro as seen for this tab so pages open straight onto their content. */
export async function skipIntro(page: Page) {
  await page.addInitScript(() => {
    try {
      window.sessionStorage.setItem("intro:seen", "1");
    } catch {
      // storage disabled: the intro will play and tests that need content will skip it
    }
  });
}

export async function waitForIntroGone(page: Page) {
  await expect(page.getByTestId("intro")).toHaveCount(0, { timeout: 10_000 });
}

export const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
export const isDesktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
export const isTablet = (page: Page) => {
  const w = page.viewportSize()?.width ?? 0;
  return w >= 768 && w < 1024;
};

/** Every stage-1 route that should exist, the product previews, and the routes that are gated off at stage 1. */
export const STAGE1_ROUTES = [
  "/",
  "/spot",
  "/scan",
  "/contracts",
  "/status",
  "/portfolio",
  "/vault",
  "/proof",
  "/offline",
  "/docs",
  "/guides",
  "/answers",
  "/legal",
  "/govern",
];
/** Served at every stage: a product preview until the part is live on the network. */
export const PREVIEW_ROUTES = ["/bridge", "/trade", "/pool"];

/**
 * Trade and Provide go live as soon as the perps contracts are in the bundled deployment (deployments/<id>.json,
 * or the stage-3 record next to it), whatever the stage. Mirrors lib/products.ts for the build under test.
 */
/** Contract names in the bundled deployment for the build under test (merged file plus stage-3 record). */
export function deployedNames(): Set<string> {
  const dir = process.env.DEPLOYMENTS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "deployments");
  const id = process.env.NEXT_PUBLIC_CHAIN_ID ?? "4663";
  const names = new Set<string>();
  for (const f of [`${id}.json`, `${id}.stage3.json`]) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    const j = JSON.parse(readFileSync(p, "utf8")) as { contracts?: Record<string, unknown>; addresses?: Record<string, unknown> };
    for (const n of [...Object.keys(j.contracts ?? {}), ...Object.keys(j.addresses ?? {})]) names.add(n);
  }
  return names;
}
function perpsDeployed(): boolean {
  const names = deployedNames();
  return ["SablePerps", "SablePerpsViews", "SableOracle", "SableRiskConfig", "SablePool"].every((n) => names.has(n));
}
export const LIVE_PRODUCT_ROUTES = perpsDeployed() ? ["/trade", "/pool"] : [];
export const GATED_ROUTES = ["/reserves", "/stake", "/guides/open-a-trade", "/guides/deposit-btc", "/docs/funding-nope"];

/** Restrict the tests in the current file or describe block to some projects. */
export function onlyProjects(t: typeof import("@playwright/test").test, names: string[], why: string) {
  t.beforeEach(({}, info) => {
    t.skip(!names.includes(info.project.name), why);
  });
}
