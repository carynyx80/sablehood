import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { ANVIL_URL, CHAIN_ID, DEPLOY_DIR } from "./env.mjs";

// Test-only EIP-1193 wallet. It is injected by Playwright as window.ethereum and forwards every request to
// anvil through Node (page.exposeFunction), using anvil's unlocked accounts: no private key exists anywhere,
// and nothing of this is part of the app bundle.

export async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
  const r = await fetch(ANVIL_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message: string; data?: unknown } };
  if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
  return j.result as T;
}

export const accounts = () => rpc<string[]>("eth_accounts");

export function deployment(): { contracts: Record<string, string> } {
  return JSON.parse(readFileSync(join(DEPLOY_DIR, `${CHAIN_ID}.json`), "utf8"));
}

/** Moves anvil's clock forward and mines a block. */
export async function warp(seconds: number) {
  await rpc("evm_increaseTime", [seconds]);
  await rpc("evm_mine");
}

/** Installs the wallet for `account` and connects it through the app's connect button. */
export async function installWallet(page: Page, account: string) {
  await page.exposeFunction("__walletRpc", async (method: string, params: unknown[]) => {
    try {
      return { result: await rpc(method, params) };
    } catch (e) {
      return { error: { code: -32603, message: (e as Error).message, data: (e as { data?: unknown }).data } };
    }
  });
  await page.addInitScript(
    ({ account, chainIdHex }) => {
      const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
      const w = window as unknown as { __walletReject?: boolean; ethereum?: unknown; __walletRpc: (m: string, p: unknown[]) => Promise<{ result?: unknown; error?: { code: number; message: string; data?: unknown } }> };
      const provider = {
        isMetaMask: false,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          switch (method) {
            case "eth_requestAccounts":
            case "eth_accounts":
              return [account];
            case "eth_chainId":
              return chainIdHex;
            case "net_version":
              return String(parseInt(chainIdHex, 16));
            case "wallet_switchEthereumChain":
            case "wallet_addEthereumChain":
              return null;
            case "wallet_requestPermissions":
            case "wallet_getPermissions":
              return [{ parentCapability: "eth_accounts" }];
            case "eth_sendTransaction":
              if (w.__walletReject) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
              break;
          }
          const r = await w.__walletRpc(method, params ?? []);
          if (r.error) throw Object.assign(new Error(r.error.message), r.error);
          return r.result;
        },
        on(ev: string, fn: (...a: unknown[]) => void) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev)!.add(fn);
          return provider;
        },
        removeListener(ev: string, fn: (...a: unknown[]) => void) {
          listeners.get(ev)?.delete(fn);
          return provider;
        },
      };
      w.ethereum = provider;
    },
    { account, chainIdHex: `0x${CHAIN_ID.toString(16)}` },
  );
}

/** Connects through the app's connect button, unless the wallet library already reconnected the injected wallet. */
export async function connect(page: Page) {
  const live = page.getByTestId("vault-live");
  const button = page.getByTestId("vault-connect").getByTestId("wallet-connect");
  await expect(live.or(button)).toBeVisible({ timeout: 20_000 });
  if (await live.isVisible()) return;
  await button.click();
  await page.getByRole("dialog").getByRole("button", { name: /browser wallet|injected/i }).first().click();
  await expect(live).toBeVisible({ timeout: 15_000 });
}

/** Makes the wallet decline (true) or accept (false) transactions. */
export const setReject = (page: Page, v: boolean) => page.evaluate((x) => ((window as unknown as { __walletReject?: boolean }).__walletReject = x), v);
