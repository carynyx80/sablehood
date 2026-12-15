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
];
/** Served at every stage: a product preview until the part is live on the network. */
export const PREVIEW_ROUTES = ["/bridge", "/trade", "/pool"];
export const GATED_ROUTES = ["/reserves", "/stake", "/guides/open-a-trade", "/guides/deposit-btc", "/docs/funding-nope"];

/** Restrict the tests in the current file or describe block to some projects. */
export function onlyProjects(t: typeof import("@playwright/test").test, names: string[], why: string) {
  t.beforeEach(({}, info) => {
    t.skip(!names.includes(info.project.name), why);
  });
}
