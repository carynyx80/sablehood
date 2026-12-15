import { expect, test } from "@playwright/test";
import { skipIntro } from "../e2e/helpers";

test("without a wallet the vault asks to connect and shows no figures", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/vault");
  await expect(page.getByTestId("vault-connect")).toBeVisible();
  await expect(page.getByTestId("account")).toHaveCount(0);
});
