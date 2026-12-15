import { expect, test } from "@playwright/test";
import { decodeFunctionResult, encodeFunctionData, type Address, type Hex } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import { cancelDigest, rotateDigest, withdrawDigest } from "@sablehood/wots";
import { skipIntro } from "../e2e/helpers";
import { CHAIN_ID } from "./env.mjs";
import { accounts, deployment, rpc } from "./wallet";

async function view<T>(functionName: "withdrawDigest" | "rotateDigest" | "cancelDigest" | "rootOf", args: readonly unknown[]): Promise<T> {
  const vault = deployment().contracts.SableVault as Address;
  const data = encodeFunctionData({ abi: SableVaultAbi, functionName, args } as never);
  const out = await rpc<Hex>("eth_call", [{ to: vault, data }, "latest"]);
  return decodeFunctionResult({ abi: SableVaultAbi, functionName, data: out } as never) as T;
}

test("the deployed vault's digest views equal @sablehood/wots byte for byte", async () => {
  const vault = deployment().contracts.SableVault as Address;
  const all = await accounts();
  const account = all[8] as Address;
  // Any account works: withdraw and cancel use the account's current root (zero when none is set).
  const root = await view<Hex>("rootOf", [account]);
  const to = all[9] as Address;
  for (const [token, amount, leaf] of [
    ["0x0000000000000000000000000000000000000000", 1n, 0],
    ["0x00000000000000000000000000000000000000c1", 10n ** 30n, 1023],
  ] as const) {
    expect(await view<Hex>("withdrawDigest", [account, token, to, amount, leaf])).toBe(withdrawDigest({ chainId: CHAIN_ID, vault, account, root, token, to, amount, leaf }));
  }
  const a = `0x${"12".repeat(32)}` as Hex;
  const b = `0x${"34".repeat(32)}` as Hex;
  expect(await view<Hex>("rotateDigest", [account, a, b])).toBe(rotateDigest({ chainId: CHAIN_ID, vault, account, oldRoot: a, newRoot: b }));
  expect(await view<Hex>("cancelDigest", [account, 7n])).toBe(cancelDigest({ chainId: CHAIN_ID, vault, account, root, exitNonce: 7n }));
});

test("/proof runs 28 of 28 in the browser and through the deployed verifier", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/proof");
  await page.getByTestId("vectors-run").click();
  await expect(page.getByTestId("vectors-local-summary")).toHaveAttribute("data-pass", "28", { timeout: 30_000 });
  await expect(page.getByTestId("vectors-chain-summary")).toHaveAttribute("data-pass", "28", { timeout: 30_000 });
  await expect(page.getByTestId("vectors-chain-summary")).toHaveAttribute("data-unavailable", "0");

  // Load a corrupted vector into the step-by-step check, then a valid one.
  await page.getByRole("button", { name: "Load vector #15" }).click();
  await page.getByTestId("check-submit").click();
  await expect(page.getByTestId("explanation")).toHaveAttribute("data-valid", "false");
  await expect(page.getByTestId("check-onchain")).toContainText("invalid");
  await page.getByRole("button", { name: "Load vector #1", exact: true }).click();
  await page.getByTestId("check-submit").click();
  await expect(page.getByTestId("explanation")).toHaveAttribute("data-valid", "true");
  await expect(page.getByTestId("explanation")).toContainText("Level 10");
  await expect(page.getByTestId("check-onchain")).toContainText("valid");

  // The vault's immutable verifier is the router's scheme 2 here.
  const info = page.getByTestId("verifier-info");
  await expect(info.getByTestId("vault-verifier")).toContainText(deployment().contracts.WotsVerifier!.toLowerCase().slice(0, 10), { ignoreCase: true, timeout: 20_000 });
  await expect(info).toContainText("Same contract as the vault's verifier");
  await expect(page.getByTestId("gas")).toBeVisible();
});
