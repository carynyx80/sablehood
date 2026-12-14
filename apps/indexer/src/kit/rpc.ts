// viem public client over the configured RPCs (archive first, fallback second).
import { createPublicClient, defineChain, fallback, http, type PublicClient, type Chain } from "viem";
import { CHAINS } from "@sablehold/config";

export function chainFor(chainId: number, rpcUrls: string[]): Chain {
  const known = CHAINS[chainId];
  return defineChain({
    id: chainId,
    name: known?.name ?? (chainId === 31337 ? "Local anvil" : `Chain ${chainId}`),
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: rpcUrls } },
  });
}

export function createRpcClient(chainId: number, urls: (string | undefined)[]): PublicClient | null {
  const list = urls.filter((u): u is string => !!u);
  if (list.length === 0) return null;
  const transports = list.map((u) => http(u, { timeout: 15_000, retryCount: 1 }));
  return createPublicClient({
    chain: chainFor(chainId, list),
    transport: transports.length === 1 ? transports[0]! : fallback(transports, { rank: false }),
  }) as PublicClient;
}

/** Host part of an RPC URL for status output: never print paths or query strings (they can carry API keys). */
export function redactUrl(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return "invalid-url";
  }
}
