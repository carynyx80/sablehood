// Phone layout of the stage-2 screens with live data: no horizontal scroll, key panels reachable.
import { expect, test } from "@playwright/test";
import { actors } from "./chain";
import { connect, injectWallet } from "./wallet";

const A = actors();

for (const path of ["/bridge", "/reserves", "/status"]) {
  test(`${path} fits a phone`, async ({ page }) => {
    const [, , alice] = await A.accounts();
    await injectWallet(page, A.s.rpc, alice!);
    await page.goto(path);
    if (path === "/bridge") {
      await connect(page);
      await expect(page.getByTestId("bridge-overview")).toBeVisible();
      await expect(page.getByTestId("deposit-tracker")).toBeVisible();
    }
    if (path === "/reserves") await expect(page.getByTestId("reserve-health")).toBeVisible();
    if (path === "/status") await expect(page.getByTestId("api-status")).toHaveAttribute("data-state", "ok");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
