import { expect, test } from "@playwright/test";
import { isDesktop, isNarrow, isTablet, skipIntro } from "./helpers";

test.beforeEach(async ({ page }) => {
  await skipIntro(page);
});

test("desktop sidebar collapses with the button and with [, and remembers it", async ({ page }) => {
  test.skip(!isDesktop(page), "desktop only");
  await page.goto("/spot");
  const sidebar = page.getByTestId("sidebar");
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");
  await page.getByTestId("sidebar-toggle").click();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBeLessThan(80);

  await page.reload();
  await expect(page.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "true");
  expect(await page.evaluate(() => document.documentElement.dataset.sidebar)).toBe("collapsed");

  await page.locator("body").click({ position: { x: 900, y: 10 } });
  await page.keyboard.press("[");
  await expect(page.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "false");
  await expect.poll(async () => (await page.getByTestId("sidebar").boundingBox())?.width).toBeGreaterThan(250);

  // "[" is ignored while typing.
  await page.goto("/scan");
  await page.getByRole("textbox").first().focus();
  await page.keyboard.press("[");
  await expect(page.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "false");
});

test("collapsed rail shows tooltips for its icons", async ({ page }) => {
  test.skip(!isDesktop(page) || test.info().project.name !== "desktop-chromium", "desktop chromium only");
  await page.goto("/spot");
  await page.getByTestId("sidebar-toggle").click();
  const link = page.getByTestId("sidebar").getByRole("link", { name: /Vault/ });
  await link.hover();
  await expect(page.getByRole("tooltip")).toContainText(/Vault/);
});

test("tablet: the rail opens as an overlay", async ({ page }) => {
  test.skip(!isTablet(page), "tablet only");
  await page.goto("/spot");
  await expect(page.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "true");
  await page.getByTestId("sidebar-toggle").click();
  const overlay = page.getByTestId("sidebar-overlay");
  await expect(overlay).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

test("mobile: tab bar and the More sheet", async ({ page }) => {
  test.skip(!isNarrow(page), "phones only");
  await page.goto("/spot");
  const bar = page.getByTestId("tabbar");
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("sidebar")).toBeHidden();
  const tabs = bar.getByRole("link");
  await expect(tabs).toHaveCount(3);
  for (const t of await tabs.all()) {
    const box = (await t.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await expect(bar.getByRole("link", { name: /Spot/ })).toHaveAttribute("aria-current", "page");

  await page.getByTestId("tab-more").click();
  await page.waitForTimeout(500); // let the sheet settle before grabbing it
  const sheet = page.getByTestId("more-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("link", { name: /Status/ })).toBeVisible();

  // Drag the handle down to dismiss.
  const handle = page.getByTestId("sheet-handle");
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + i * 30);
    await page.waitForTimeout(16); // one frame per step, like a finger
  }
  await page.mouse.up();
  await expect(sheet).toHaveCount(0);

  // Navigating from the sheet closes it.
  await page.getByTestId("tab-more").click();
  await page.getByTestId("more-sheet").getByRole("link", { name: /Status/ }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByTestId("more-sheet")).toHaveCount(0);
});

test("top bar shows the Unaudited badge and the wallet button", async ({ page }) => {
  await page.goto("/portfolio");
  await expect(page.getByTestId("badge-unaudited").first()).toBeVisible();
  await expect(page.getByRole("banner").getByTestId("wallet-connect")).toBeVisible();
  await expect(page.getByTestId("badge-custodial")).toHaveCount(0);
});

test("the guide to the custodial bridge carries the badge", async ({ page }) => {
  await page.goto("/docs/bridge");
  // The site header shows badges from sm upward.
  test.skip((page.viewportSize()?.width ?? 0) < 640, "badges are in the menu on very small screens");
  await expect(page.getByTestId("badge-custodial").first()).toBeVisible();
});
