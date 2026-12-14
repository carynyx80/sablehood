// Screenshots for docs/screenshots/ at deviceScaleFactor 2. Needs a running production server:
//   pnpm build && pnpm start -p 3100 &  then  pnpm screenshots
// BASE_URL overrides the server address.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const out = join(dirname(fileURLToPath(import.meta.url)), "../../../docs/screenshots");
mkdirSync(out, { recursive: true });

const viewports = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const shots = [
  { name: "landing", path: "/", full: true },
  { name: "intro", path: "/", intro: true },
  { name: "docs", path: "/docs", full: true },
  { name: "docs-trust", path: "/docs/trust", full: false },
  { name: "spot", path: "/spot", full: false },
];

const browser = await chromium.launch();
for (const [vpName, vp] of Object.entries(viewports)) {
  for (const s of shots) {
    const ctx = await browser.newContext({ ...vp, reducedMotion: "no-preference" });
    const page = await ctx.newPage();
    if (!s.intro) await page.addInitScript(() => sessionStorage.setItem("intro:seen", "1"));
    await page.goto(base + s.path, { waitUntil: "networkidle" });
    if (s.intro) {
      await page.getByTestId("intro-enter").waitFor({ state: "visible", timeout: 10_000 });
      await page.waitForTimeout(900);
    } else {
      await page.getByTestId("intro").waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(600);
    }
    const file = join(out, `${s.name}-${vpName}.png`);
    await page.screenshot({ path: file, fullPage: Boolean(s.full) });
    console.log(file);
    await ctx.close();
  }
}
await browser.close();
