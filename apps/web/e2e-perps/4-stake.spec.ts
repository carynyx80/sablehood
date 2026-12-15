import { expect, test } from "@playwright/test";
import { SableSatsAbi, SableStakingAbi } from "@sablehood/abi";
import type { Abi } from "viem";
import { formatSats } from "../src/lib/format";
import { chain, openConnected, state } from "./fixtures";

test("stake: stake, receive a sats distribution, claim it, request an unstake and withdraw after the cooldown", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  const staking = ch.a.SableStaking!;
  await openConnected(page, "/stake", s.accounts.staker);
  await expect(page.getByTestId("stake-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("stake-token-mismatch")).toHaveCount(0);
  await expect(page.getByTestId("stake-wallet")).toContainText("1,000 TST");
  await expect(page.getByTestId("stake-no-distributions")).toBeVisible();

  await page.getByTestId("stake-amount").fill("400");
  await page.getByTestId("stake-approve").click();
  await expect(page.getByTestId("stake-submit")).toBeEnabled();
  await page.getByTestId("stake-submit").click();
  await expect(page.getByTestId("stake-mine")).toContainText("400 TST");
  await expect(page.getByTestId("stake-total")).toContainText("400 TST");
  await expect(page.getByTestId("stake-claim")).toBeDisabled();

  // a distribution: sats sent to the staking contract, then notifyReward
  await ch.send(s.accounts.deployer, { address: ch.a.SableSats!, abi: SableSatsAbi as Abi, functionName: "transfer", args: [staking, 50_000n] });
  await ch.send(s.accounts.deployer, { address: staking, abi: SableStakingAbi as Abi, functionName: "notifyReward" });
  await expect(page.getByTestId("stake-distributions")).toContainText(formatSats(50_000n));
  const earned = (await ch.client.readContract({ address: staking, abi: SableStakingAbi, functionName: "earned", args: [s.accounts.staker] })) as bigint;
  expect(earned).toBeGreaterThan(0n);
  await expect(page.getByTestId("stake-earned")).toHaveText(formatSats(earned));
  const before = await ch.sats(s.accounts.staker);
  await page.getByTestId("stake-claim").click();
  await expect(page.getByTestId("stake-earned")).toHaveText(formatSats(0n));
  expect((await ch.sats(s.accounts.staker)) - before).toBe(earned);

  await page.getByTestId("unstake-amount").fill("150");
  await page.getByTestId("unstake-submit").click();
  await expect(page.getByTestId("stake-mine")).toContainText("250 TST");
  await expect(page.getByTestId("stake-pending")).toContainText("150 TST");
  await expect(page.getByTestId("stake-withdraw")).toBeDisabled();
  // UNSTAKE_COOLDOWN is 7 days
  await ch.warp(7 * 24 * 3600 + 60);
  await expect(page.getByTestId("stake-withdraw")).toBeEnabled();
  await page.getByTestId("stake-withdraw").click();
  await expect(page.getByTestId("stake-wallet")).toContainText("750 TST");
});
