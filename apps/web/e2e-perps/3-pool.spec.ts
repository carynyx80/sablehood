import { expect, test } from "@playwright/test";
import { SablePoolAbi } from "@sablehood/abi";
import { formatSats } from "../src/lib/format";
import { chain, openConnected, state } from "./fixtures";

test("pool: NAV, assets and reserved from the contract; deposit, request a withdrawal, claim after the cooldown", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  const pool = ch.a.SablePool!;
  const read = async (functionName: "nav" | "totalAssets" | "reserved") =>
    (await ch.client.readContract({ address: pool, abi: SablePoolAbi, functionName })) as bigint;

  await openConnected(page, "/pool", s.accounts.deployer);
  await expect(page.getByTestId("pool-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("pool-account-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("pool-assets")).toContainText(formatSats(await read("totalAssets")));
  await expect(page.getByTestId("pool-reserved")).toContainText(formatSats(await read("reserved")));
  await expect(page.getByTestId("pool-nav")).toContainText(formatSats(await read("nav")));
  await expect(page.getByTestId("pool-utilisation")).toContainText("%");

  const wallet = await ch.sats(s.accounts.deployer);
  await page.getByTestId("pool-deposit").fill("300000");
  await page.getByTestId("pool-approve").click();
  await expect(page.getByTestId("pool-deposit-submit")).toBeEnabled();
  await page.getByTestId("pool-deposit-submit").click();
  await expect(page.getByTestId("pool-wallet-sats")).toHaveText(formatSats(wallet - 300_000n));
  const shares = (await ch.client.readContract({ address: pool, abi: SablePoolAbi, functionName: "balanceOf", args: [s.accounts.deployer] })) as bigint;
  expect(shares).toBeGreaterThan(0n);
  await expect(page.getByTestId("pool-assets")).toContainText(formatSats(await read("totalAssets")));

  await page.getByTestId("pool-withdraw").fill(shares.toString());
  await page.getByTestId("pool-withdraw-submit").click();
  const state0 = page.locator('[data-testid^="pool-request-state-"]');
  await expect(state0).toHaveCount(1);
  await expect(state0).toContainText("unlocks");
  await expect(page.locator('[data-testid^="pool-claim-"]')).toBeDisabled();

  // lpCooldownSec (SableRiskConfig default 48 h)
  await ch.warp(48 * 3600 + 60);
  await expect(state0).toContainText("claimable");
  await expect(page.locator('[data-testid^="pool-claim-"]')).toBeEnabled();
  await page.locator('[data-testid^="pool-claim-"]').click();
  await expect(page.locator('[data-testid^="pool-request-"]')).toHaveCount(0);
  const back = (await ch.sats(s.accounts.deployer)) - (wallet - 300_000n);
  expect(back).toBeGreaterThan(0n);
  await expect(page.getByTestId("pool-wallet-sats")).toHaveText(formatSats(wallet - 300_000n + back));
  await expect(page.getByTestId("pool-history")).toBeVisible();
});
