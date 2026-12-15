import { expect, test } from "@playwright/test";
import { GATED_ROUTES, LIVE_PRODUCT_ROUTES, PREVIEW_ROUTES, STAGE1_ROUTES, onlyProjects, skipIntro } from "./helpers";

const stage = process.env.NEXT_PUBLIC_STAGE ?? "1";

test.describe("no horizontal scroll at 320 px", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  onlyProjects(test, ["pixel-7", "iphone-14"], "run on phone projects");
  for (const route of [...STAGE1_ROUTES, ...PREVIEW_ROUTES, "/docs/trust", "/docs/threat-model", "/guides/swap-a-stock", "/does-not-exist"]) {
    test(route, async ({ page }) => {
      await skipIntro(page);
      await page.goto(route);
      await expect(page.getByTestId("intro")).toHaveCount(0, { timeout: 10_000 });
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `scrollWidth ${sw} > ${cw}`).toBeLessThanOrEqual(cw);
    });
  }
});

test.describe("stage gating", () => {
  test.skip(stage !== "1", "assumes a stage-1 build");
  onlyProjects(test, ["desktop-chromium"], "server behaviour; one project is enough");
  for (const route of GATED_ROUTES) {
    test(`${route} is a 404 at stage 1`, async ({ page }) => {
      const res = await page.goto(route);
      expect(res?.status()).toBe(404);
      await expect(page.getByText(/empty hold/i).first()).toBeVisible();
    });
  }
  for (const route of PREVIEW_ROUTES.filter((r) => !LIVE_PRODUCT_ROUTES.includes(r))) {
    test(`${route} is a product preview at stage 1`, async ({ page }) => {
      await skipIntro(page);
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.getByTestId(`preview-${route.slice(1)}`)).toBeVisible();
      await expect(page.getByTestId("preview-status")).toBeVisible();
    });
  }
  for (const route of STAGE1_ROUTES) {
    test(`${route} is served`, async ({ page }) => {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
    });
  }
  for (const route of LIVE_PRODUCT_ROUTES) {
    test(`${route} is live once the perps contracts are deployed`, async ({ page }) => {
      await skipIntro(page);
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.getByTestId(`${route.slice(1)}-workspace`)).toBeVisible();
    });
  }
  test("/govern is served but not linked from the navigation", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/spot");
    const hrefs = await page.locator("nav a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    expect(hrefs).not.toContain("/govern");
    await page.goto("/govern");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  test("navigation never links to gated routes", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/spot");
    const hrefs = await page.locator("a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    for (const g of ["/reserves", "/stake"]) expect(hrefs).not.toContain(g);
    for (const p of PREVIEW_ROUTES) expect(hrefs).toContain(p);
  });
  test("security headers are set", async ({ request }) => {
    const res = await request.get("/");
    const h = res.headers();
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).not.toContain("unsafe-eval");
    expect(h["strict-transport-security"]).toContain("max-age=");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toBeTruthy();
    expect(h["x-content-type-options"]).toBe("nosniff");
  });
});
