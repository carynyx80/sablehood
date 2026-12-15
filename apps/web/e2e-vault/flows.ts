import { expect, type Page } from "@playwright/test";
import { skipIntro } from "../e2e/helpers";
import { connect, installWallet } from "./wallet";

export const PASSWORD = "e2e only password, guards nothing";

export async function openVault(page: Page, account: string) {
  await skipIntro(page);
  await installWallet(page, account);
  await page.goto("/vault");
  await connect(page);
  await expect(page.getByTestId("read-status")).toHaveAttribute("data-status", "agree", { timeout: 20_000 });
}

async function waitConfirmed(page: Page, scope: string) {
  const progress = page.getByTestId(scope).getByTestId("tx-progress");
  await expect(progress).toHaveAttribute("data-status", /confirmed|failed/, { timeout: 60_000 });
  const status = await progress.getAttribute("data-status");
  if (status === "failed") throw new Error(`${scope} failed: ${await progress.getByTestId("tx-error").textContent()}`);
}

/** Creates a key on this device, registers its root and returns the 24 words. */
export async function createKeyAndRoot(page: Page): Promise<string> {
  await page.getByTestId("key-create").click();
  const words = await page.getByTestId("phrase-words").locator("li span.text-bone").allTextContents();
  expect(words).toHaveLength(24);
  await page.getByTestId("phrase-continue").click();
  const check = page.getByTestId("phrase-check");
  const index = Number(await check.getAttribute("data-index"));
  await check.fill(words[index - 1]!);
  await page.getByTestId("phrase-check-submit").click();
  await page.getByTestId("key-password").fill(PASSWORD);
  await page.getByTestId("key-password2").fill(PASSWORD);
  await page.getByTestId("key-password-submit").click();
  await expect(page.getByTestId("set-root")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("set-root-submit").click();
  await waitConfirmed(page, "set-root");
  await expect(page.getByTestId("account-root")).toContainText(/0x[0-9a-f]{64}/);
  return words.join(" ");
}

export async function deposit(page: Page, amount: string) {
  const panel = page.getByTestId("deposit");
  await panel.getByTestId("deposit-amount").fill(amount);
  await panel.getByTestId("deposit-submit").click();
  await waitConfirmed(page, "deposit");
}

export async function withdraw(page: Page, amount: string, to?: string) {
  const panel = page.getByTestId("withdraw");
  if (to) await panel.getByTestId("withdraw-to").fill(to);
  await panel.getByTestId("withdraw-amount").fill(amount);
  await panel.getByTestId("withdraw-submit").click();
}

export { waitConfirmed };
