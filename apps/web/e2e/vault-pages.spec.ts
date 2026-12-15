import { expect, test } from "@playwright/test";
import { deployedNames, onlyProjects, skipIntro } from "./helpers";

// Without deployments/<chainId>.json (the default build) the live screens stay honest.
test.beforeEach(async ({ page }) => {
  await skipIntro(page);
});
onlyProjects(test, ["desktop-chromium", "pixel-7"], "content checks run on two projects");

test("vault says not deployed and shows no figures", async ({ page }) => {
  test.skip(deployedNames().has("SableVault"), "the vault is deployed on this build's network");
  await page.goto("/vault");
  await expect(page.getByText(/Not deployed on this network yet/).first()).toBeVisible();
  await expect(page.getByTestId("vault-live")).toHaveCount(0);
});

test("proof runs the 28 vectors in the browser; the contract column stays unavailable", async ({ page }) => {
  await page.goto("/proof");
  await page.getByTestId("vectors-run").click();
  await expect(page.getByTestId("vectors-local-summary")).toHaveAttribute("data-pass", "28", { timeout: 30_000 });
  await expect(page.getByTestId("vectors-chain-summary")).toHaveAttribute("data-unavailable", "28");
  await expect(page.getByTestId("vectors-chain-summary")).toContainText("unavailable");
});

test("offline explains what is stored where", async ({ page }) => {
  await page.goto("/offline");
  await expect(page.getByTestId("offline-where")).toContainText("Never stored, never sent");
});
