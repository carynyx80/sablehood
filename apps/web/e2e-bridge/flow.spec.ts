// The stage-2 bridge story against local anvil (section 17): deposit address derived and matched,
// confirmations from the relay, proof and mint; reserves recompute and inclusion; withdraw and payout
// proof; pause with its expiry; queued deposit minted after unpause; over-cap marking; overdue stopping
// minting and turning /status red; and a mismatching registered script refused.
import { expect, test, type Page } from "@playwright/test";
import { addressToScript, bytesToHex, hexToBytes, scriptToAddress } from "@sablehood/btc";
import { DepositRegistryAbi } from "@sablehood/abi/generated/DepositRegistry";
import { SableBridgeAbi } from "@sablehood/abi/generated/SableBridge";
import { actors } from "./chain";
import { connect, injectWallet } from "./wallet";
import type { MinedTx } from "./btc";

test.describe.configure({ mode: "serial" });

const A = actors();
let ops: `0x${string}`;
let alice: `0x${string}`;
let bob: `0x${string}`;
const reserve: { txid: string; vout: number; valueSats: bigint; script: string }[] = [];
let first: MinedTx;
let p2wsh: Uint8Array;

async function open(page: Page, account: `0x${string}`, path = "/bridge") {
  page.on("console", (m) => m.text().startsWith("e2e-wallet") && console.log(m.text()));
  await injectWallet(page, A.s.rpc, account);
  await page.goto(path);
  await connect(page);
  await expect(page.getByTestId("bridge-read-state").or(page.getByTestId("reserves-read-state")).first()).toHaveAttribute("data-read-status", "agree");
}

test.beforeAll(async () => {
  const acc = await A.accounts();
  ops = acc[0]!;
  alice = acc[2]!;
  bob = acc[3]!;
});

test("honest framing, badges and live bridge state", async ({ page }) => {
  await open(page, alice);
  await expect(page.getByTestId("bridge-framing")).toContainText("can be stolen");
  await expect(page.getByTestId("bridge-framing")).toContainText("What the contracts enforce");
  await expect(page.getByTestId("badge-custodial")).toBeVisible();
  await expect(page.getByTestId("badge-unaudited")).toBeVisible();
  await expect(page.getByTestId("relay-tip")).toContainText(/\d/);
  // no attestation yet: reserves are not healthy, so a deposit would queue
  await expect(page.getByTestId("bridge-unhealthy")).toBeVisible();
  await expect(page.getByTestId("deposit-limits")).toContainText("max is 0.1 BTC");
});

test("deposit: address derived in the browser, confirmations from the relay, proven and minted", async ({ page }) => {
  await open(page, alice);
  await page.getByTestId("request-address").click();
  await expect(page.getByTestId("tx-status")).toHaveAttribute("data-state", "done");
  await expect(page.getByTestId("awaiting-registration")).toBeVisible();

  const d = await A.register(ops, alice);
  await expect(page.getByTestId("address-verified")).toBeVisible();
  await expect(page.getByTestId("deposit-address")).toHaveText(d.address);
  expect(d.address.startsWith("bcrt1q")).toBe(true);

  p2wsh = hexToBytes(d.scriptPubKey);
  first = (await A.mine(ops, 1, [{ script: p2wsh, value: 1_000_000n }]))!;
  await page.locator("#check-hash").fill(first.blockHashDisplay);
  await page.getByTestId("check-block").getByRole("button").click();
  await expect(page.getByTestId("check-result")).toContainText("1 of 6");
  await A.mine(ops, 5);
  await expect(page.getByTestId("check-result")).toContainText("6 confirmations", { timeout: 30_000 });

  reserve.push({ txid: first.txidDisplay, vout: 0, valueSats: 1_000_000n, script: d.scriptPubKey });
  await A.attest(ops, reserve);
  await A.proveDeposit(ops, first);
  const item = page.getByTestId("deposit-item").first();
  await expect(item).toHaveAttribute("data-state", "minted");
  await expect(item).toContainText("1,000,000 sats");
  await expect(item).toContainText(first.txidDisplay);
});

test("reserves: health from the ledger, recompute and inclusion against the on-chain root", async ({ page }) => {
  await open(page, alice, "/reserves");
  await expect(page.getByTestId("reserve-health")).toHaveAttribute("data-healthy", "true");
  await expect(page.getByTestId("attested-total")).toContainText("1,000,000 sats");
  await expect(page.getByTestId("sats-supply")).toContainText("1,000,000 sats");
  await expect(page.getByTestId("custody-descriptor")).toContainText("wsh(sortedmulti(2,[");
  // the api has no database here: the page says so instead of inventing a list
  await expect(page.getByTestId("utxo-api-state")).toContainText("db-unavailable");
  const list = reserve.map((u) => ({ ...u, valueSats: u.valueSats.toString() }));
  await page.getByTestId("utxo-paste").fill(JSON.stringify(list));
  await page.getByTestId("utxo-recompute").click();
  await expect(page.getByTestId("recompute-result")).toHaveAttribute("data-root-match", "true");
  await expect(page.getByTestId("recompute-result")).toHaveAttribute("data-total-match", "true");
  await page.getByTestId("inclusion-txid").fill(first.txidDisplay);
  await page.getByTestId("inclusion-vout").fill("0");
  await page.getByTestId("inclusion-submit").click();
  await expect(page.getByTestId("inclusion-result")).toHaveAttribute("data-status", "included");
  await page.getByTestId("inclusion-vout").fill("1");
  await page.getByTestId("inclusion-submit").click();
  await expect(page.getByTestId("inclusion-result")).toHaveAttribute("data-status", "not-in-list");
  await expect(page.getByTestId("attestation-history")).toContainText("1,000,000 sats");
});

test("withdraw: address validated, burn, queue position, payout proven, Paid", async ({ page }) => {
  await open(page, alice);
  await page.getByTestId("tab-withdraw").click();
  await expect(page.getByTestId("sats-balance")).toContainText("1,000,000");
  await page.getByTestId("withdraw-amount").fill("400000");
  await page.getByTestId("withdraw-fee").fill("2000");
  await page.getByTestId("withdraw-address").fill("bc1qvyq0cc6rahyvsazfdje0twl7ez82ndmuac2lhv");
  await expect(page.getByTestId("address-check")).toHaveAttribute("data-ok", "false");
  await expect(page.getByTestId("withdraw-review")).toBeDisabled();
  const valid = scriptToAddress(Uint8Array.from([0x00, 0x14, ...new Uint8Array(20).fill(0xab)]), "regtest");
  await page.getByTestId("withdraw-address").fill(valid);
  await expect(page.getByTestId("address-check")).toHaveAttribute("data-ok", "true");
  await page.getByTestId("withdraw-amount").fill("10000");
  await expect(page.getByTestId("withdraw-problems")).toContainText("smallest withdrawal");
  await page.getByTestId("withdraw-amount").fill("400000");
  await page.getByTestId("withdraw-review").click();
  await expect(page.getByTestId("withdraw-review-card")).toContainText("0.00398 BTC to 0.004 BTC");
  await page.getByTestId("withdraw-confirm").click();
  await expect(page.getByTestId("tx-status")).toHaveAttribute("data-state", "done");
  const item = page.getByTestId("withdrawal-item").first();
  await expect(item).toHaveAttribute("data-state", "pending");
  await expect(item.getByTestId("queue-position")).toHaveText("Next in line for payout");
  await expect(page.getByTestId("sats-balance")).toContainText("600,000");

  // custody pays on Bitcoin from the reserve (test tx spending the deposit output, change back to the
  // deposit script); the relayer proves the payout with the spent transaction as evidence
  const script = addressToScript(valid, "regtest");
  const payout = (await A.mine(ops, 1, [{ script, value: 398_500n }, { script: p2wsh, value: 601_000n }], { txid: first.txid, vout: 0 }))!;
  await A.mine(ops, 5);
  await A.send(ops, { address: A.a("SableBridge"), abi: SableBridgeAbi, functionName: "provePayout", args: [[1n], payout.blockHash, payout.raw, payout.proof, payout.txIndex, [0], [first.raw]] });
  await expect(item).toHaveAttribute("data-state", "paid");
  await expect(item.getByTestId("payout-txid")).toContainText(payout.txidDisplay);
  await expect(item).toContainText("398,500 sats paid in output 0");
  // the spent deposit output left the reserve; the change output is the reserve from now on
  reserve.splice(0, 1, { txid: payout.txidDisplay, vout: 1, valueSats: 601_000n, script: bytesToHex(p2wsh) });
});

test("pause: shown with its automatic expiry, withdrawals refused, a proven deposit queues and mints after unpause", async ({ page }) => {
  await A.send(ops, { address: A.a("SableBridge"), abi: SableBridgeAbi, functionName: "pause" });
  await open(page, alice);
  await expect(page.getByTestId("bridge-paused")).toBeVisible();
  await expect(page.getByTestId("pause-expiry")).toContainText(/in 1[34] d/);
  await page.getByTestId("tab-withdraw").click();
  await expect(page.getByTestId("withdraw-paused")).toBeVisible();
  await page.getByTestId("tab-deposit").click();

  // a second payment to alice's address is proven while paused: recorded and queued
  const m = (await A.mine(ops, 1, [{ script: p2wsh, value: 50_000n }]))!;
  await A.mine(ops, 5);
  await A.proveDeposit(ops, m);
  const queued = page.locator('[data-testid="deposit-item"][data-state="queued"]');
  await expect(queued).toContainText("the bridge is paused");
  await expect(queued.getByTestId("mint-queued")).toBeDisabled();

  // governor unpauses; reserves are attested again (covering both outputs); anyone may mint the queued deposit
  await A.send(ops, { address: A.a("SableBridge"), abi: SableBridgeAbi, functionName: "unpause" });
  reserve.push({ txid: m.txidDisplay, vout: 0, valueSats: 50_000n, script: bytesToHex(p2wsh) });
  await A.mine(ops, 1);
  await A.attest(ops, reserve);
  await page.reload();
  await connect(page);
  await expect(queued.getByTestId("mint-queued")).toBeEnabled();
  await queued.getByTestId("mint-queued").click();
  await expect(page.locator('[data-testid="deposit-item"][data-state="minted"]')).toHaveCount(2);
});

test("over-cap deposit is recorded, not minted, and offers a refund address", async ({ page }) => {
  const m = (await A.mine(ops, 1, [{ script: p2wsh, value: 20_000_000n }]))!;
  await A.mine(ops, 5);
  await A.proveDeposit(ops, m);
  await open(page, alice);
  const item = page.locator('[data-testid="deposit-item"][data-state="overcap"]');
  await expect(item).toContainText("Over cap, not minted");
  await expect(item.getByRole("button", { name: "Set refund address" })).toBeVisible();
});

test("overdue withdrawal stops minting: /bridge alarms and /status goes red", async ({ page }) => {
  const valid = scriptToAddress(Uint8Array.from([0x00, 0x14, ...new Uint8Array(20).fill(0xcd)]), "regtest");
  await A.send(alice, { address: A.a("SableBridge"), abi: SableBridgeAbi, functionName: "requestWithdrawal", args: [`0x${bytesToHex(addressToScript(valid, "regtest"))}`, 30_000n, 1_000n] });
  await A.warp(24 * 3600 + 60);
  await open(page, alice);
  await expect(page.getByTestId("bridge-overdue")).toBeVisible();
  await page.getByTestId("tab-withdraw").click();
  await expect(page.locator('[data-testid="withdrawal-item"][data-state="overdue"]')).toBeVisible();

  await page.goto("/status");
  await expect(page.getByTestId("api-status")).toHaveAttribute("data-state", "ok");
  await expect(page.getByTestId("status-bridge-health")).toHaveAttribute("data-tone", "ember");
  await expect(page.getByTestId("status-bridge")).toContainText("Withdrawal overdue");
});

test("a registered script that does not match the published keys is refused", async ({ page }) => {
  await A.send(bob, { address: A.a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "requestAddress" });
  const info = (await A.pub.readContract({ address: A.a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "depositInfo", args: [bob] })) as readonly [boolean, number, string];
  const wrong = A.depositAddress(info[1] + 7);
  await A.send(ops, { address: A.a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "registerScript", args: [bob, info[1], `0x${wrong.scriptHash}`] });
  await open(page, bob);
  await expect(page.getByTestId("address-mismatch")).toBeVisible();
  await expect(page.getByTestId("deposit-address")).toHaveCount(0);
  await page.goto("/status");
  await expect(page.getByTestId("status-mismatch")).toContainText(`index ${info[1]}`);
});
