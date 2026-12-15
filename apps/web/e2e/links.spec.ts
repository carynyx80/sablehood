import { expect, test } from "@playwright/test";
import { onlyProjects } from "./helpers";

// Crawl docs, guides and answers; every internal link must resolve and every in-page anchor must exist.
onlyProjects(test, ["desktop-chromium"], "crawler runs once");

test("docs, guides and answers have no broken links", async ({ page, request, baseURL }) => {
  test.setTimeout(180_000);
  const start = ["/docs", "/guides", "/answers", "/legal"];
  const queue = [...start];
  const seen = new Set<string>();
  const checked = new Map<string, number>();
  const broken: string[] = [];
  const externals = new Set<string>();

  while (queue.length) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await page.goto(path);
    if (!res || res.status() !== 200) {
      broken.push(`${path} → ${res?.status()}`);
      continue;
    }
    const links = await page.locator("main a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    for (const href of links) {
      if (/^(https?:|mailto:)/.test(href)) {
        externals.add(href);
        continue;
      }
      const url = new URL(href, baseURL! + path);
      if (url.hash && url.pathname === new URL(baseURL! + path).pathname) {
        const id = decodeURIComponent(url.hash.slice(1));
        if ((await page.locator(`[id="${id}"]`).count()) === 0) broken.push(`${path} → missing anchor #${id}`);
        continue;
      }
      const p = url.pathname;
      if (!checked.has(p)) checked.set(p, (await request.get(p)).status());
      if (checked.get(p) !== 200) broken.push(`${path} → ${p} (${checked.get(p)})`);
      if (/^\/(docs|guides)(\/|$)|^\/answers$/.test(p)) queue.push(p);
    }
  }
  expect(broken, broken.join("\n")).toEqual([]);
  expect(seen.size).toBeGreaterThan(20);
  for (const e of externals) expect(e.startsWith("https://"), e).toBe(true);
});
