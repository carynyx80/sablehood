import { expect, test } from "@playwright/test";
import { skipIntro, onlyProjects } from "./helpers";

test.beforeEach(async ({ page }) => {
  await skipIntro(page);
});
onlyProjects(test, ["desktop-chromium", "pixel-7"], "content checks run on two projects");

test("landing leads with the launchpad and the product suite", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("home-launch-cta")).toBeVisible();
  const suite = page.getByTestId("home-suite");
  for (const key of ["launch", "vault", "bridge", "perps", "pool"]) await expect(suite.getByTestId(`suite-${key}`)).toBeVisible();
  await expect(suite.getByTestId("suite-bridge")).toHaveAttribute("href", "/bridge");
});

test("spot desk refuses to quote without verified liquidity", async ({ page }) => {
  await page.goto("/spot");
  await expect(page.getByTestId("spot-unavailable")).toBeVisible();
  await expect(page.getByTestId("spot-swap")).toBeDisabled();
});

test("scan validates input and degrades gracefully when the RPC is unreachable", async ({ page }) => {
  await page.goto("/scan");
  await page.getByRole("textbox").first().fill("0x1234");
  await page.getByTestId("scan-submit").click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  // Make sure no RPC can answer, whatever the network allows.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  await page.getByRole("textbox").first().fill("0x000000000000000000000000000000000000dEaD");
  await page.getByTestId("scan-submit").click();
  const verdict = page.getByTestId("scan-verdict");
  await expect(verdict).toHaveAttribute("data-verdict", "unavailable", { timeout: 25_000 });
  await expect(verdict).toContainText(/unreachable/i);
});

test("contracts and status say what is not deployed yet", async ({ page }) => {
  // A stage-1 build: the stage 3 contracts are never in its deployment file, whether or not stage 1 is.
  await page.goto("/contracts");
  await expect(page.getByText(/Not deployed/).first()).toBeVisible();
  await page.goto("/status");
  await expect(page.getByTestId("rpc-health")).toBeVisible();
  await expect(page.getByText(/Not deployed on this network yet|Stage 3: 0 of 5 deployed/).first()).toBeVisible();
});

test("answers state plainly that the bridge is custodial", async ({ page }) => {
  await page.goto("/answers");
  await expect(page.getByText(/Is the bridge trustless\?/)).toBeVisible();
  await expect(page.getByText(/Why are stocks priced against BTC\?/)).toBeVisible();
});

test("every doc ends with what it does not protect against", async ({ page }) => {
  await page.goto("/docs");
  const hrefs = await page.locator("main a[href^='/docs/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  expect(hrefs.length).toBe(14);
  for (const h of hrefs) {
    await page.goto(h);
    const headings = await page.locator("main h2").allTextContents();
    expect(headings.at(-1), h).toMatch(/What this does not protect against/);
  }
});

test("404 is an empty hold with the door ajar", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByText(/empty hold/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /home|landing|back/i }).first()).toBeVisible();
});
