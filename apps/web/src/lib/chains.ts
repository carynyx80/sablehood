import { CHAINS, type ChainConfig } from "@/config";
import { env } from "./env";

/** Chain config for the network this build targets (NEXT_PUBLIC_CHAIN_ID). No viem import: safe for every page. */
export const activeChainConfig: ChainConfig = CHAINS[env.NEXT_PUBLIC_CHAIN_ID]!;

export function explorerAddressUrl(address: string, cfg: ChainConfig = activeChainConfig): string {
  return `${cfg.explorer.value.replace(/\/$/, "")}/address/${address}`;
}
