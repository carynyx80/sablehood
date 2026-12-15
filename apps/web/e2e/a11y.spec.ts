import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { PREVIEW_ROUTES, STAGE1_ROUTES, skipIntro, onlyProjects } from "./helpers";

// Zero serious or critical axe violations on every stage-1 route, plus a doc and a guide.
onlyProjects(test, ["desktop-chromium", "pixel-7"], "chromium desktop and phone");

for (const route of [...STAGE1_ROUTES, ...PREVIEW_ROUTES, "/docs/trust", "/guides/open-a-vault", "/does-not-exist"]) {
  test(`axe: ${route}`, async ({ page }) => {
    await skipIntro(page);
    await page.goto(route);
    await expect(page.getByTestId("intro")).toHaveCount(0, { timeout: 10_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 4).join(", ")}`)).toEqual([]);
  });
}

test("intro dialog is accessible", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("intro-enter")).toBeVisible({ timeout: 8_000 });
  const r = await new AxeBuilder({ page }).include("[data-testid=intro]").analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => v.id)).toEqual([]);
});
