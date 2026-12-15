// Test helpers for the perps e2e suite: the local chain from Node (keeper, price pushes, time) and an
// EIP-1193 provider injected into the page that forwards to anvil. No private keys anywhere: anvil's
// unlocked accounts sign eth_sendTransaction, so nothing secret is in the page or the bundle.
import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Address, type PublicClient } from "viem";
import { SableOracleAbi, SablePerpsAbi, SablePerpsViewsAbi, SableSatsAbi } from "@sablehood/abi";
import { STATE_FILE } from "./env";

export interface StackState {
  rpc: string;
  accounts: { deployer: Address; trader: Address; lp: Address; keeper: Address; keyed: Address; staker: Address };
  addresses: Record<string, Address>;
  feeds: { btc: Address; btcSecondary: Address; stock: Address; sequencer: Address };
  tokenAddress: Address;
}

export const state = (): StackState => JSON.parse(readFileSync(STATE_FILE, "utf8"));

export const CHAIN_ID = 46630;

/** The test feed's ABI (packages/contracts/test/perps/mocks/MockAggregator.sol), only what the suite calls. */
export const feedAbi = [
  { type: "function", name: "push", stateMutability: "nonpayable", inputs: [{ name: "answer_", type: "int256" }], outputs: [] },
] as const satisfies Abi;

export function chain(s: StackState = state()) {
  const c = defineChain({ id: CHAIN_ID, name: "local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [s.rpc] } } });
  const client = createPublicClient({ chain: c, transport: http(s.rpc) }) as PublicClient;
  // Senders are impersonated on anvil (stack.ts): eth_sendTransaction needs no key.
  const wallet = createWalletClient({ chain: c, transport: http(s.rpc) });
  const send = async (account: Address, p: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }) => {
    const hash = await wallet.writeContract({ ...p, account } as never);
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${p.functionName} reverted`);
    return r;
  };
  const rpc = (method: string, params: unknown[] = []) => client.request({ method: method as never, params: params as never });
  const warp = async (sec: number) => {
    await rpc("evm_increaseTime", [sec]);
    await rpc("anvil_mine", ["0x1"]);
  };
  /** Pushes a fresh round on every feed (BTC primary + secondary agree), one second after the last block. */
  const pushPrices = async (btcUsd: bigint, stockUsd: bigint = 250n * 10n ** 8n) => {
    await warp(2);
    for (const [address, answer] of [
      [s.feeds.btc, btcUsd],
      [s.feeds.btcSecondary, btcUsd],
      [s.feeds.stock, stockUsd],
    ] as const) {
      await send(s.accounts.deployer, { address, abi: feedAbi, functionName: "push", args: [answer] });
    }
  };
  const a = s.addresses;
  const lastOrderId = async () => ((await client.readContract({ address: a.SablePerps!, abi: SablePerpsAbi, functionName: "nextOrderId" })) as bigint) - 1n;
  /** Keeper: executes `id` after a fresh round. */
  const execute = async (id: bigint) => send(s.accounts.keeper, { address: a.SablePerps!, abi: SablePerpsAbi as Abi, functionName: "executeOrder", args: [id] });
  const priceOf = async (market: bigint) =>
    (await client.readContract({ address: a.SableOracle!, abi: SableOracleAbi, functionName: "getPrice", args: [market] })) as { price: bigint; status: number };
  const health = async (account: Address, market: bigint) =>
    (await client.readContract({ address: a.SablePerpsViews!, abi: SablePerpsViewsAbi, functionName: "positionHealth", args: [account, market] })) as readonly [
      { pnl: bigint; equity: bigint; liquidatable: boolean },
      bigint,
      bigint,
      bigint,
      bigint,
    ];
  const sats = async (account: Address) =>
    (await client.readContract({ address: a.SableSats!, abi: SableSatsAbi, functionName: "balanceOf", args: [account] })) as bigint;
  return { client, wallet, send, rpc, warp, pushPrices, lastOrderId, execute, priceOf, health, sats, a };
}

/** Injects an EIP-1193 provider for `account` that forwards every call to the local node. */
export async function installWallet(page: Page, account: Address, s: StackState = state()) {
  await page.addInitScript(
    ({ rpc, account, chainIdHex }) => {
      try {
        window.sessionStorage.setItem("intro:seen", "1");
      } catch {
        // storage disabled
      }
      const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
      let id = 0;
      const forward = async (method: string, params: unknown[]) => {
        const r = await fetch(rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        });
        const j = await r.json();
        if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
        return j.result;
      };
      const provider = {
        isMetaMask: false,
        request: async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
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
            case "wallet_watchAsset":
              return null;
            case "wallet_requestPermissions":
            case "wallet_getPermissions":
              return [{ parentCapability: "eth_accounts" }];
            case "wallet_revokePermissions":
              return null;
            case "eth_sendTransaction": {
              const [tx] = params as [Record<string, unknown>];
              return forward("eth_sendTransaction", [{ ...tx, from: account }]);
            }
            default:
              return forward(method, params);
          }
        },
        on: (e: string, fn: (...a: unknown[]) => void) => {
          if (!listeners.has(e)) listeners.set(e, new Set());
          listeners.get(e)!.add(fn);
        },
        removeListener: (e: string, fn: (...a: unknown[]) => void) => listeners.get(e)?.delete(fn),
      };
      Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
    },
    { rpc: s.rpc, account, chainIdHex: `0x${CHAIN_ID.toString(16)}` },
  );
}

/** Opens `path` with the injected wallet and connects it through the wallet button. */
export async function openConnected(page: Page, path: string, account: Address) {
  await installWallet(page, account);
  await page.goto(path);
  const connected = page.getByRole("button", { name: new RegExp(`${account}`, "i") }).first();
  // the injected connector may reconnect on its own once it has been used in this browser context
  const already = await connected.waitFor({ timeout: 4_000 }).then(
    () => true,
    () => false,
  );
  if (already) return;
  await page.getByTestId("wallet-connect").first().click();
  await page.getByRole("button", { name: /Browser Wallet/i }).click();
  await expect(connected).toBeVisible();
}
