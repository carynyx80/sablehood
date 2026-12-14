import { expect, test } from "@playwright/test";
import { skipIntro, waitForIntroGone } from "./helpers";

test.describe("intro", () => {
  test("plays on first visit, labels the header example, and Enter opens the door and starts sound", async ({ page }) => {
    await page.goto("/");
    const intro = page.getByTestId("intro");
    await expect(intro).toBeVisible();
    await expect(intro).toHaveAttribute("data-mode", "full");
    await expect(intro.getByText(/Example · Bitcoin genesis block header/).first()).toBeVisible();
    const enter = page.getByTestId("intro-enter");
    await expect(enter).toBeVisible({ timeout: 8_000 });
    await expect(intro).toHaveAttribute("data-phase", "ready");
    await expect(enter).toBeFocused();
    await enter.click();
    await waitForIntroGone(page);
    expect(await page.evaluate(() => sessionStorage.getItem("intro:seen"))).toBe("1");
    // Sound started inside the Enter gesture and is on.
    const toggle = page.getByTestId("sound-toggle").first();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("h1")).toBeVisible();
  });

  test("keyboard: Enter on the focused button enters", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("intro-enter")).toBeFocused({ timeout: 8_000 });
    await page.keyboard.press("Enter");
    await waitForIntroGone(page);
  });

  test("Skip appears after half a second and dismisses the intro", async ({ page }) => {
    await page.goto("/");
    const skip = page.getByTestId("intro-skip");
    await expect(skip).toBeVisible({ timeout: 3_000 });
    await skip.click();
    await waitForIntroGone(page);
    await expect(page.locator("h1")).toBeVisible();
    // Sound was never started by a skip.
    await expect(page.getByTestId("sound-toggle").first()).toHaveAttribute("aria-pressed", "false");
  });

  test("returning in the same session gets a short fade, not the full intro", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/");
    const intro = page.getByTestId("intro");
    if (await intro.count()) await expect(intro).toHaveAttribute("data-mode", "fade");
    await waitForIntroGone(page);
  });

  test("Replay intro plays it again", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/");
    await waitForIntroGone(page);
    const replay = page.getByTestId("replay-intro").first();
    await replay.scrollIntoViewIfNeeded();
    await replay.click();
    await expect(page.getByTestId("intro")).toHaveAttribute("data-mode", /full|reduced/);
    await page.keyboard.press("Escape");
    await waitForIntroGone(page);
  });

  test("Replay intro from an app page returns to the landing intro", async ({ page, isMobile }) => {
    await skipIntro(page);
    await page.goto("/status");
    const w = page.viewportSize()!.width;
    if (w < 768) {
      await page.getByTestId("tab-more").click();
      await page.getByTestId("more-sheet").getByTestId("replay-intro").click();
    } else {
      await page.getByTestId("sidebar").getByTestId("replay-intro").click();
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("intro")).toHaveAttribute("data-mode", /full|reduced/);
    void isMobile;
  });
});

test.describe("intro with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("shows a static frame with Enter, no animation timeline", async ({ page }) => {
    await page.goto("/");
    const intro = page.getByTestId("intro");
    await expect(intro).toHaveAttribute("data-mode", "reduced");
    await expect(intro).toHaveAttribute("data-phase", "ready");
    await page.getByTestId("intro-enter").click();
    await waitForIntroGone(page);
  });
});
