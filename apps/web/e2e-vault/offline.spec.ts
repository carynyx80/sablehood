import { expect, test } from "@playwright/test";
import { mnemonic, verify } from "@sablehood/wots";
import { skipIntro } from "../e2e/helpers";
import { CHAIN_ID } from "./env.mjs";
import { deployment } from "./wallet";

test("offline signing with the network cut: no request leaves the page and the phrase is never stored", async ({ page, context }) => {
  await skipIntro(page);
  await page.goto("/offline");
  await expect(page.getByTestId("offline-live")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // From here on, every request fails and is recorded.
  const requests: string[] = [];
  await context.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await context.setOffline(true);
  await expect(page.getByTestId("offline-network")).toHaveAttribute("data-online", "false");

  await page.getByTestId("offline-generate").click();
  const phrase = (await page.getByTestId("offline-phrase").inputValue()).trim();
  expect(phrase.split(" ")).toHaveLength(24);
  expect(() => mnemonic.toEntropy(phrase)).not.toThrow();

  const contract = deployment().contracts.SableVault!;
  await page.getByTestId("offline-chain").fill(String(CHAIN_ID));
  await page.getByTestId("offline-contract").fill(contract);
  await page.getByTestId("offline-epoch").fill("0");
  await page.getByTestId("offline-build").click();
  await expect(page.getByTestId("offline-root")).toContainText(/0x[0-9a-f]{64}/, { timeout: 60_000 });
  const root = (await page.getByTestId("offline-root").textContent())!.trim();

  const digest = `0x${"5a".repeat(32)}`;
  await page.getByTestId("offline-digest").fill(digest);
  await page.getByTestId("offline-sign-submit").click();
  await expect(page.getByTestId("offline-export")).toBeVisible();
  const exported = JSON.parse(await page.getByTestId("offline-json").textContent() ?? "{}");
  expect(exported).toMatchObject({ v: 1, scheme: "wots+", chainId: CHAIN_ID, contract: contract.toLowerCase(), epoch: 0, root, leaf: 0, digest });
  expect(verify(exported.digest, exported.root, exported.leaf, exported.sig)).toBe(true);
  const download = page.waitForEvent("download");
  await page.getByTestId("offline-download").click();
  expect((await download).suggestedFilename()).toBe(`wots-signature-${CHAIN_ID}-leaf0-5a5a5a5a.json`);

  // The same key refuses a different digest.
  await page.getByTestId("offline-digest").fill(`0x${"a5".repeat(32)}`);
  await page.getByTestId("offline-leaf").fill("0");
  await page.getByTestId("offline-sign-submit").click();
  await expect(page.getByTestId("offline-sign")).toContainText("already signed a different digest");

  // The 28 vectors run offline too.
  await page.getByTestId("vectors-run").click();
  await expect(page.getByTestId("vectors-local-summary")).toHaveAttribute("data-pass", "28", { timeout: 30_000 });

  // Nothing went out, and no storage holds the phrase.
  expect(requests.filter((u) => !u.startsWith("blob:") && !u.startsWith("data:"))).toEqual([]);
  const stored = await page.evaluate(async () => {
    const out: string[] = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.cookie];
    for (const info of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const name of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((res) => {
          const q = db.transaction(name).objectStore(name).getAll();
          q.onsuccess = () => res(q.result);
        });
        out.push(JSON.stringify(rows));
      }
      db.close();
    }
    return out.join("\n");
  });
  expect(stored).toContain(root.slice(2, 20));
  for (const w of [phrase, phrase.split(" ").slice(0, 3).join(" ")]) expect(stored).not.toContain(w);

  await page.getByTestId("offline-forget").click();
  await expect(page.getByTestId("offline-phrase")).toHaveValue("");
  await expect(page.getByTestId("offline-root")).toHaveCount(0);
});
