import { expect, test } from "@playwright/test";
import { SablePerpsAbi, SableSatsAbi } from "@sablehood/abi";
import { buildTree, deriveSeeds, mnemonic } from "@sablehood/wots";
import type { Abi } from "viem";
import { CHAIN_ID, chain, openConnected, state } from "./fixtures";

// A throwaway phrase for this local chain only (the BIP-39 test vector of all-"abandon" entropy).
const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

test("keyed margin withdraw: the wallet-only path is closed, the phrase rebuilds the tree, one key is spent", async ({ page }) => {
  test.setTimeout(240_000);
  const s = state();
  const ch = chain(s);
  const perps = ch.a.SablePerps!;
  const tree = buildTree(deriveSeeds(mnemonic.toEntropy(PHRASE), CHAIN_ID, perps, 0));
  await ch.send(s.accounts.keyed, { address: ch.a.SableSats!, abi: SableSatsAbi as Abi, functionName: "approve", args: [perps, 500_000n] });
  await ch.send(s.accounts.keyed, { address: perps, abi: SablePerpsAbi as Abi, functionName: "depositCollateral", args: [500_000n] });
  await ch.send(s.accounts.keyed, { address: perps, abi: SablePerpsAbi as Abi, functionName: "setRoot", args: [tree.root] });

  await openConnected(page, "/trade", s.accounts.keyed);
  await expect(page.getByTestId("account-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("free-margin")).toHaveText("500,000 sats");
  await expect(page.getByTestId("quantum-state")).toContainText("keys used: 0");
  await expect(page.getByTestId("margin-withdraw-submit")).toHaveCount(0);

  await page.getByTestId("margin-withdraw").fill("120000");
  await page.getByTestId("margin-phrase").fill(PHRASE);
  await page.getByTestId("margin-build").click();
  await expect(page.getByTestId("margin-matched")).toContainText("epoch 0", { timeout: 120_000 });
  const before = await ch.sats(s.accounts.keyed);
  await page.getByTestId("margin-key-withdraw").click();
  await expect(page.getByTestId("free-margin")).toHaveText("380,000 sats");
  await expect(page.getByTestId("quantum-state")).toContainText("keys used: 1");
  await expect(page.getByTestId("margin-key-error")).toHaveCount(0);
  expect((await ch.sats(s.accounts.keyed)) - before).toBe(120_000n);
  const used = (await ch.client.readContract({ address: perps, abi: SablePerpsAbi, functionName: "usedCount", args: [tree.root] })) as bigint;
  expect(used).toBe(1n);
});
