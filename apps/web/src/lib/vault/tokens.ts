import { erc20Abi, type Address, type PublicClient } from "viem";
import { STOCK_TOKENS, TOKENS, type TokenConfig } from "@/config";
import { NATIVE } from "./state";

export interface TokenMeta {
  address: Address;
  symbol: string;
  decimals: number;
  /** Config entry when the address is a verified entry for this chain. */
  config: TokenConfig | null;
}

export const isNative = (a: Address) => a.toLowerCase() === NATIVE;

/** Verified config entry for an address on a chain (unverified entries are ignored, V2 / V5). */
export function knownToken(chainId: number, address: Address): TokenConfig | null {
  const all = [...(TOKENS[chainId] ?? []), ...(STOCK_TOKENS[chainId] ?? [])];
  return all.find((t) => t.address.verified && t.address.value.toLowerCase() === address.toLowerCase()) ?? null;
}

/** Symbol and decimals read from the token itself; native ETH is address(0) with 18 decimals. */
export async function readTokenMeta(client: Pick<PublicClient, "readContract">, chainId: number, address: Address, nativeSymbol: string): Promise<TokenMeta> {
  if (isNative(address)) return { address, symbol: nativeSymbol, decimals: 18, config: null };
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }).catch(() => null),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  const config = knownToken(chainId, address);
  return { address, symbol: symbol ?? config?.symbol ?? `${address.slice(0, 6)}…${address.slice(-4)}`, decimals: Number(decimals), config };
}
