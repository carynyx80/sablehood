// A config value shown on screen must carry where it came from and when.
export interface Sourced<T> {
  value: T;
  sourceUrl: string;
  asOf: string; // ISO date
  verified: boolean; // true only once logged in docs/verification-log.md
  vItem?: string; // e.g. "V2"
}

export const SOURCES = {
  rhChainDocs: "https://docs.robinhood.com/chain",
  rhTokenContracts: "https://docs.robinhood.com/chain/token-contracts",
} as const;
