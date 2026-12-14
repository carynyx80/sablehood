import type { Sourced } from "./sources";
import { SOURCES } from "./sources";

export interface ChainConfig {
  id: number;
  name: string;
  testnet: boolean;
  publicRpc: Sourced<string>;
  explorer: Sourced<string>;
}

// Values carried from the prior research (spec section 2). NOT re-verified from this build environment:
// docs.robinhood.com and the chain RPCs were unreachable (see docs/verification-log.md, V1/V2).
const asOf = "2026-12-14";
export const CHAINS: Record<number, ChainConfig> = {
  4663: {
    id: 4663,
    name: "Robinhood Chain",
    testnet: false,
    publicRpc: { value: "https://rpc.mainnet.chain.robinhood.com", sourceUrl: SOURCES.rhChainDocs, asOf, verified: false, vItem: "V1" },
    explorer: { value: "https://robinhoodchain.blockscout.com", sourceUrl: SOURCES.rhChainDocs, asOf, verified: false, vItem: "V1" },
  },
  46630: {
    id: 46630,
    name: "Robinhood Chain Testnet",
    testnet: true,
    publicRpc: { value: "https://rpc.testnet.chain.robinhood.com", sourceUrl: SOURCES.rhChainDocs, asOf, verified: false, vItem: "V1" },
    explorer: { value: "https://explorer.testnet.chain.robinhood.com", sourceUrl: SOURCES.rhChainDocs, asOf, verified: false, vItem: "V1" },
  },
};

export const MAINNET_ID = 4663;
export const TESTNET_ID = 46630;
