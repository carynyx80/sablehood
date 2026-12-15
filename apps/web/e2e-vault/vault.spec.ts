import { expect, test } from "@playwright/test";
import { decodeFunctionResult, encodeFunctionData, toFunctionSelector, type Hex } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import { createKeyAndRoot, deposit, openVault, PASSWORD, waitConfirmed, withdraw } from "./flows";
import { accounts, connect, deployment, installWallet, rpc, setReject, warp } from "./wallet";
import { skipIntro } from "../e2e/helpers";

// Live vault flows against SableVault on a local anvil (chain id 46630) deployed by DeployStage1.s.sol.
// Accounts: 0 deployer, 1 router admin, 2 vault owner; each test below uses its own account from 3 on.

test.describe.configure({ mode: "serial" });

test("create a key, register the root, deposit, withdraw with a one-time key", async ({ page }) => {
  const [, , , me] = await accounts();
  await openVault(page, me!);
  await expect(page.getByTestId("account-root")).toContainText("No root set");
  await createKeyAndRoot(page);
  await expect(page.getByTestId("account-key")).toContainText("Unlocked in this tab");
  await expect(page.getByTestId("key-meter")).toContainText("0 of 1,024 one-time keys used");

  await deposit(page, "1.5");
  await expect(page.getByTestId("account-balances")).toContainText("1.5 ETH");

  const recipient = (await accounts())[9]!;
  const before = BigInt(await rpc<string>("eth_getBalance", [recipient, "latest"]));
  await expect(page.getByTestId("withdraw-leaf")).toContainText("#0");
  await withdraw(page, "0.25", recipient);
  await waitConfirmed(page, "withdraw");
  const after = BigInt(await rpc<string>("eth_getBalance", [recipient, "latest"]));
  expect(after - before).toBe(250000000000000000n);
  await expect(page.getByTestId("account-balances")).toContainText("1.25 ETH");
  await expect(page.getByTestId("key-meter")).toContainText("1 of 1,024 one-time keys used");
  await expect(page.getByTestId("key-meter-recent")).toContainText("#0");
  await expect(page.getByTestId("withdraw-leaf")).toContainText("#1");

  // The used leaf is recorded on chain.
  const vault = deployment().contracts.SableVault!;
  const root = (await page.getByTestId("account-root").locator("code").textContent())!.trim();
  const isUsed = async (leaf: number) =>
    decodeFunctionResult({
      abi: SableVaultAbi,
      functionName: "isUsed",
      data: await rpc<Hex>("eth_call", [{ to: vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "isUsed", args: [root as Hex, leaf] }) }, "latest"]),
    });
  expect(await isUsed(0)).toBe(true);
  expect(await isUsed(1)).toBe(false);

  // Lock, then unlock with the password from the stored encrypted key.
  await page.getByTestId("key-lock").click();
  await expect(page.getByTestId("account-key")).toContainText("Stored, locked");
  await page.getByTestId("unlock-password").fill(PASSWORD);
  await page.getByTestId("unlock-submit").click();
  await expect(page.getByTestId("account-key")).toContainText("Unlocked in this tab", { timeout: 30_000 });
});

test("a declined wallet request leaves the signature in the tray; resending lands it", async ({ page }) => {
  const [, , , , me] = await accounts();
  await openVault(page, me!);
  await createKeyAndRoot(page);
  await deposit(page, "1");
  await setReject(page, true);
  await withdraw(page, "0.1");
  await expect(page.getByTestId("withdraw").getByTestId("tx-error")).toContainText(/declined/);
  const tray = page.getByTestId("signed-tray");
  await expect(tray).toBeVisible();
  await expect(tray).toContainText("Key #0");
  await expect(tray).toContainText("Not sent yet");
  // A different withdrawal would need a new key: the next one offered is #1.
  await expect(page.getByTestId("withdraw-leaf")).toContainText("#1");
  await setReject(page, false);
  await tray.getByTestId("tray-resend").click();
  await waitConfirmed(page, "signed-tray");
  await expect(page.getByTestId("signed-tray")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId("account-balances")).toContainText("0.9 ETH");
  await expect(page.getByTestId("key-meter")).toContainText("1 of 1,024");
});

test("exit: request, timers, cancel with a key, request again, execute after 14 days, account closed", async ({ page }) => {
  const [, , , , , me, , , dest] = await accounts();
  await openVault(page, me!);
  await createKeyAndRoot(page);
  await deposit(page, "2");

  const exit = page.getByTestId("exit");
  await exit.getByTestId("exit-request-ack").check();
  await exit.getByTestId("exit-request").click();
  await waitConfirmed(page, "exit");
  await expect(page.getByTestId("exit-state")).toHaveAttribute("data-state", "1");
  await expect(exit.getByTestId("exit-unlocks-in")).toContainText(/1[34]d \d\dh/);
  await expect(exit.getByTestId("exit-expires-in")).toContainText(/2[01]d/);
  await expect(exit).toContainText(/someone has your wallet key/);

  await exit.getByTestId("exit-cancel").click();
  await waitConfirmed(page, "exit");
  await expect(page.getByTestId("exit-state")).toHaveAttribute("data-state", "0");
  await expect(page.getByTestId("key-meter")).toContainText("1 of 1,024");

  await exit.getByTestId("exit-to").fill(dest!);
  await exit.getByTestId("exit-request-ack").check();
  await exit.getByTestId("exit-request").click();
  await waitConfirmed(page, "exit");
  await expect(page.getByTestId("exit-state")).toHaveAttribute("data-state", "1");

  await warp(14 * 86_400);
  await page.getByRole("button", { name: "Read again" }).first().click();
  await expect(page.getByTestId("exit-state")).toHaveAttribute("data-state", "2", { timeout: 20_000 });
  await expect(exit.getByTestId("exit-execute")).toBeDisabled();
  await exit.getByTestId("exit-execute-ack").check();
  const before = BigInt(await rpc<string>("eth_getBalance", [dest, "latest"]));
  await exit.getByTestId("exit-execute").click();
  await expect(page.getByTestId("closed")).toBeVisible({ timeout: 30_000 });
  const after = BigInt(await rpc<string>("eth_getBalance", [dest, "latest"]));
  expect(after - before).toBe(2_000000000000000000n);
  await expect(page.getByTestId("closed-empty")).toBeVisible();

  // Closed for good: a reload still shows it, and no key or deposit form is offered.
  await page.reload();
  await expect(page.getByTestId("closed")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("deposit")).toHaveCount(0);
  await expect(page.getByTestId("key-panel")).toHaveCount(0);
});

test("restore on a fresh device retires keys near the last used one, then rotate", async ({ browser }) => {
  const [, , , , , , me] = await accounts();
  const ctx1 = await browser.newContext();
  const page1 = await ctx1.newPage();
  await openVault(page1, me!);
  const phrase = await createKeyAndRoot(page1);
  await deposit(page1, "1");
  await withdraw(page1, "0.1");
  await waitConfirmed(page1, "withdraw");
  const oldRoot = (await page1.getByTestId("account-root").locator("code").textContent())!.trim();
  await ctx1.close();

  // A new browser profile: no stored key, no ledger.
  const ctx2 = await browser.newContext();
  const page = await ctx2.newPage();
  await openVault(page, me!);
  await expect(page.getByTestId("account-key")).toContainText("Not on this device");
  await page.getByTestId("key-restore").click();
  await page.getByTestId("restore-phrase").fill(phrase);
  await page.getByTestId("restore-submit").click();
  await page.getByTestId("key-password").fill(PASSWORD);
  await page.getByTestId("key-password2").fill(PASSWORD);
  await page.getByTestId("key-password-submit").click();
  await expect(page.getByText(/Restored\. 17 keys near the last used one were retired/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("withdraw-leaf")).toContainText("#17");

  await page.getByTestId("rotate-submit").click();
  await waitConfirmed(page, "rotate");
  const newRoot = (await page.getByTestId("account-root").locator("code").textContent())!.trim();
  expect(newRoot).not.toBe(oldRoot);
  // rotateRoot also signs with the new root's first key (proof of possession), so #0 of the new tree is spent.
  await expect(page.getByTestId("key-meter")).toContainText("1 of 1,024");
  await expect(page.getByTestId("key-meter-recent")).toContainText("#0");
  await expect(page.getByTestId("withdraw-leaf")).toContainText("#1");
  await expect(page.getByTestId("account-key")).toContainText("Unlocked in this tab");
  await withdraw(page, "0.1");
  await waitConfirmed(page, "withdraw");
  await expect(page.getByTestId("account-balances")).toContainText("0.8 ETH");
  await ctx2.close();
});

test("signing is off when only one RPC answers or when they disagree", async ({ page }) => {
  const [, , , , , , , me] = await accounts();
  await skipIntro(page);
  await installWallet(page, me!);
  // Secondary RPC (localhost) unreachable.
  await page.route(/^http:\/\/localhost:\d+\/?$/, (r) => r.abort());
  await page.goto("/vault");
  await connect(page);
  await expect(page.getByTestId("read-status")).toHaveAttribute("data-status", "single", { timeout: 20_000 });
  await expect(page.getByTestId("read-status")).toContainText(/Signing is off/);
  await page.unroute(/^http:\/\/localhost:\d+\/?$/);

  // Secondary RPC answers, but the vault's verifier() result is altered by one bit (still a valid address,
  // so the read decodes and the two answers simply differ).
  await page.route(/^http:\/\/localhost:\d+\/?$/, async (route) => {
    // CORS preflight carries no JSON body: pass it through untouched.
    if (route.request().method() !== "POST") return route.continue();
    const body = route.request().postDataJSON() as { method?: string; params?: { data?: string }[] } | { method?: string; params?: { data?: string }[] }[];
    // Node may resolve "localhost" to ::1 while anvil listens on 127.0.0.1: fetch the same node by address.
    const res = await route.fetch({ url: route.request().url().replace("//localhost:", "//127.0.0.1:") });
    const json = await res.json();
    const verifierSelector = toFunctionSelector("verifier()");
    const tamper = (req: { method?: string; params?: { data?: string }[] }, out: { result?: unknown }) => {
      const data = req?.params?.[0]?.data ?? "";
      if (req?.method === "eth_call" && data.startsWith(verifierSelector) && typeof out?.result === "string" && out.result.length > 2) {
        const r = out.result;
        out.result = r.slice(0, -1) + (r.endsWith("0") ? "1" : "0");
      }
    };
    if (Array.isArray(body)) body.forEach((b, i) => tamper(b, json[i]));
    else tamper(body, json);
    await route.fulfill({ response: res, json });
  });
  await page.getByRole("button", { name: "Read again" }).first().click();
  await expect(page.getByTestId("read-status")).toHaveAttribute("data-status", "disagree", { timeout: 20_000 });
  await expect(page.getByTestId("key-create")).toHaveCount(0);
  await expect(page.getByTestId("deposit")).toHaveCount(0);
});
