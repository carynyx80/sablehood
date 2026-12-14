import { defineChain, type Chain } from "viem";
import { CHAINS, type ChainConfig } from "@/config";
import { activeChainConfig } from "./chains";
import { rpcEndpoints } from "./env";

/** viem chain objects built from the shared config package. RPC URLs come from env, else the (unverified) config value. */
export function toViemChain(cfg: ChainConfig, rpcUrls: string[]): Chain {
  return defineChain({
    id: cfg.id,
    name: cfg.name,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: rpcUrls.length ? rpcUrls : [cfg.publicRpc.value] } },
    blockExplorers: { default: { name: "Blockscout", url: cfg.explorer.value } },
    testnet: cfg.testnet,
  });
}

export const activeChain: Chain = toViemChain(
  activeChainConfig,
  rpcEndpoints().map((r) => r.url),
);

/** Every configured chain, active one first. Non-active chains use their config RPC. */
export const allChains: [Chain, ...Chain[]] = [
  activeChain,
  ...Object.values(CHAINS)
    .filter((c) => c.id !== activeChainConfig.id)
    .map((c) => toViemChain(c, [c.publicRpc.value])),
];
