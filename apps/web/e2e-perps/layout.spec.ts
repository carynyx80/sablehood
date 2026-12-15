import { expect, test } from "@playwright/test";
import { installWallet, state } from "./fixtures";

for (const path of ["/trade", "/pool", "/stake", "/portfolio"]) {
  test(`${path} has no horizontal scroll on a phone`, async ({ page }) => {
    const s = state();
    await installWallet(page, s.accounts.trader);
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { overflow, wide } = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll("main *")]
        .filter((e) => e.getBoundingClientRect().right > w + 1)
        .slice(0, 5)
        .map((e) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").slice(0, 60)}`);
      return { overflow: document.documentElement.scrollWidth - w, wide };
    });
    expect(overflow, wide.join("\n")).toBeLessThanOrEqual(0);
  });
}
