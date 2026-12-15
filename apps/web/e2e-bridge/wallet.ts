// Test-only EIP-1193 provider, injected into the page by the spec (never part of the app bundle). It
// forwards every request to anvil, whose unlocked accounts sign eth_sendTransaction. No private key exists.
import { expect, type Page } from "@playwright/test";

export async function injectWallet(page: Page, rpcUrl: string, account: string) {
  await page.addInitScript(
    ({ rpcUrl, account }) => {
      const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
      let id = 0;
      // like a real extension: no accounts until the page asks for them (no silent reconnect race)
      let granted = false;
      const call = async (method: string, params: unknown[] = []) => {
        const res = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
        const j = await res.json();
        if (j.error) console.warn("e2e-wallet", method, JSON.stringify(params), JSON.stringify(j.error));
        if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code ?? -32603, data: j.error.data });
        return j.result;
      };
      const provider = {
        isMetaMask: false,
        request: async ({ method, params }: { method: string; params?: unknown[] }) => {
          switch (method) {
            case "eth_requestAccounts":
              granted = true;
              return [account];
            case "eth_accounts":
              return granted ? [account] : [];
            case "wallet_requestPermissions":
            case "wallet_getPermissions":
              return [{ parentCapability: "eth_accounts" }];
            case "wallet_switchEthereumChain":
            case "wallet_addEthereumChain":
            case "wallet_watchAsset":
              return null;
            case "wallet_revokePermissions":
              return null;
            default:
              return call(method, params ?? []);
          }
        },
        on: (e: string, fn: (...a: unknown[]) => void) => {
          if (!listeners.has(e)) listeners.set(e, new Set());
          listeners.get(e)!.add(fn);
          return provider;
        },
        removeListener: (e: string, fn: (...a: unknown[]) => void) => {
          listeners.get(e)?.delete(fn);
          return provider;
        },
      };
      Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
      try {
        window.sessionStorage.setItem("intro:seen", "1");
      } catch {
        // storage disabled
      }
    },
    { rpcUrl, account },
  );
}

/** Opens the connect dialog and picks the injected browser wallet; leaves no dialog open. */
export async function connect(page: Page) {
  const account = page.getByRole("button", { name: /^Account 0x/ }).first();
  const connectBtn = page.getByTestId("wallet-connect").first();
  await expect(account.or(connectBtn)).toBeVisible();
  if (await connectBtn.isVisible()) {
    await connectBtn.click();
    const option = page.getByRole("button", { name: /Browser Wallet/i }).first();
    await expect(option.or(account)).toBeVisible();
    if (await option.isVisible()) await option.click();
  }
  await expect(account).toBeVisible();
  // close whichever RainbowKit dialog is still open
  for (let i = 0; i < 3 && (await page.getByRole("dialog").count()) > 0; i++) await page.keyboard.press("Escape");
}
