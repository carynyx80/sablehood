import { expect, test } from "@playwright/test";
import { SablePerpsAbi, SablePoolAbi, SableSatsAbi } from "@sablehood/abi";
import type { Abi } from "viem";
import { formatLiqPrice } from "../src/lib/perps/format";
import { chain, installWallet, openConnected, state } from "./fixtures";

const BTC = 0n;
const usd = (n: bigint) => n * 10n ** 8n;

test.describe.configure({ mode: "serial" });

test("markets come from chain; a config-disabled market and stale prices are shown honestly", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  await installWallet(page, s.accounts.trader);
  await page.goto("/trade");
  await expect(page.getByTestId("trade-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("market-BTC-USD")).toBeVisible();
  await expect(page.getByTestId("market-TSLA-BTC")).toBeVisible();

  // the stack moved the chain a day ahead after the first rounds: BTC-USD is frozen (price too old)
  expect((await ch.priceOf(BTC)).status).toBe(2);
  await expect(page.getByTestId("status-BTC-USD").first()).toHaveAttribute("data-status", "frozen");
  await expect(page.getByTestId("status-BTC-USD").first()).toContainText("price too old");

  // TSLA-BTC: listed on chain, disabled in this build's market list, outside its market hours
  await page.getByTestId("market-TSLA-BTC").click();
  await expect(page.getByTestId("market-blocked")).toHaveAttribute("data-block", "configDisabled");
  await expect(page.getByTestId("status-TSLA-BTC").first()).toContainText("market hours");
  await expect(page.getByTestId("ticket-submit")).toBeDisabled();

  // fresh rounds: BTC-USD opens
  await ch.pushPrices(usd(100_000n));
  await page.getByTestId("market-BTC-USD").click();
  await expect(page.getByTestId("status-BTC-USD").first()).toHaveAttribute("data-status", "open");
  await expect(page.getByTestId("market-blocked")).toHaveCount(0);
  await expect(page.getByTestId("market-price")).toContainText("$100,000.00");
});

test("deposit margin, open a BTC-USD long through the two-step order, see health from the views contract", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  await ch.pushPrices(usd(100_000n));
  // the pool is the counterparty: without LP assets every open fails the utilisation check
  await ch.send(s.accounts.lp, { address: ch.a.SableSats!, abi: SableSatsAbi as Abi, functionName: "approve", args: [ch.a.SablePool!, 4_000_000n] });
  await ch.send(s.accounts.lp, { address: ch.a.SablePool!, abi: SablePoolAbi as Abi, functionName: "deposit", args: [4_000_000n, s.accounts.lp] });
  await openConnected(page, "/trade", s.accounts.trader);
  await expect(page.getByTestId("account-read")).toHaveAttribute("data-read", "agree");
  await expect(page.getByTestId("wallet-sats")).toHaveText("5,000,000 sats");

  await page.getByTestId("margin-deposit").fill("1000000");
  await page.getByTestId("margin-approve").click();
  await expect(page.getByTestId("margin-deposit-submit")).toBeEnabled();
  await page.getByTestId("margin-deposit-submit").click();
  await expect(page.getByTestId("free-margin")).toHaveText("1,000,000 sats");

  await page.getByTestId("side-long").click();
  await page.getByTestId("ticket-collateral").fill("200000");
  await page.getByTestId("ticket-leverage").fill("5");
  await expect(page.getByTestId("ticket-preview")).toBeVisible();
  await expect(page.getByTestId("preview-max-payout")).toContainText("sats");
  await expect(page.getByTestId("ticket-checks")).toHaveCount(0);
  await expect(page.getByTestId("ticket-submit")).toBeEnabled();
  await page.getByTestId("ticket-submit").click();

  const id = await ch.lastOrderId();
  await expect(page.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "pending");
  // same round as the request: not executable yet
  await expect(ch.execute(id)).rejects.toThrow();
  await ch.pushPrices(usd(100_000n));
  await ch.execute(id);
  await expect(page.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "executed");
  await expect(page.getByTestId("position-BTC-USD")).toBeVisible();

  // the liquidation price on screen is the one SablePerpsViews.positionHealth returns
  const [, , , liq] = await ch.health(s.accounts.trader, BTC);
  await expect(page.getByTestId("liq-BTC-USD")).toHaveText(formatLiqPrice(true, true, liq, "none at any price"));
  await expect(page.getByTestId("funding-BTC-USD")).toBeVisible();
  await expect(page.getByTestId("borrow-BTC-USD")).toBeVisible();
});

test("an order cancels when the executed price is outside the acceptable price; the owner can cancel too", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  await ch.pushPrices(usd(100_000n));
  // the LP account trades here: it has sats and no position
  await ch.send(s.accounts.lp, { address: ch.a.SableSats!, abi: SableSatsAbi as Abi, functionName: "approve", args: [ch.a.SablePerps!, 400_000n] });
  await ch.send(s.accounts.lp, { address: ch.a.SablePerps!, abi: SablePerpsAbi as Abi, functionName: "depositCollateral", args: [400_000n] });
  const p2 = page;
  await openConnected(p2, "/trade", s.accounts.lp);
  await p2.getByTestId("side-short").click();
  await p2.getByTestId("ticket-collateral").fill("100000");
  await p2.getByTestId("ticket-leverage").fill("3");
  await p2.getByTestId("ticket-submit").click();
  const id = await ch.lastOrderId();
  await expect(p2.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "pending");
  // price drops 2 % (tolerance is 0.5 %): a short's minimum acceptable price is missed
  await ch.pushPrices(usd(98_000n));
  await ch.execute(id);
  await expect(p2.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "cancelled");
  await expect(p2.getByTestId(`order-${id}`)).toContainText("price outside your acceptable price");

  // owner cancel
  await p2.getByTestId("ticket-collateral").fill("100000");
  await p2.getByTestId("ticket-submit").click();
  const id2 = await ch.lastOrderId();
  await expect(p2.getByTestId(`cancel-${id2}`)).toBeEnabled();
  await p2.getByTestId(`cancel-${id2}`).click();
  await expect(p2.getByTestId(`order-${id2}`)).toHaveAttribute("data-state", "cancelled");
  await expect(p2.getByTestId(`order-${id2}`)).toContainText("cancelled by you");
});

test("stale price turns the market close-only; closing still works and the position goes away", async ({ page }) => {
  const s = state();
  const ch = chain(s);
  await ch.pushPrices(usd(100_000n));
  await openConnected(page, "/trade", s.accounts.trader);
  await expect(page.getByTestId("position-BTC-USD")).toBeVisible();

  // heartbeat 3,600 s + grace 600 s: just past it the price is stale -> close-only
  await ch.warp(4_300);
  await expect(page.getByTestId("status-BTC-USD").first()).toHaveAttribute("data-status", "closeOnly");
  await expect(page.getByTestId("status-BTC-USD").first()).toContainText("price is stale");
  await expect(page.getByTestId("ticket-submit")).toBeDisabled();

  await page.getByTestId("close-BTC-USD").click();
  const id = await ch.lastOrderId();
  await expect(page.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "pending");
  await ch.pushPrices(usd(101_000n));
  await ch.execute(id);
  await expect(page.getByTestId(`order-${id}`)).toHaveAttribute("data-state", "executed");
  await expect(page.getByTestId("positions-empty")).toBeVisible();
});
