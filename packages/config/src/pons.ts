import type { Sourced } from "./sources";

// Every launch made through this app is paired with BTC: `btcPair` is the one Pons quote asset the launch page
// passes as `pairToken`, and the LaunchRegistry refuses any launch paired with something else. Whether Pons
// currently accepts it (`approvedPairTokens`, `pairTokenEconomics`) is read live, never assumed. It is [VERIFY]
// item L7, verified on 4663 on 2026-12-15 (docs/verification-log.md); the owner signed off on the chain checks.
//
// Pons is a third-party token launchpad on Robinhood Chain (docs: https://docs.ponsfamily.com/v2). The launch
// page talks to Pons' own contracts; nothing here is ours. Every address below is [VERIFY] item L1 in
// docs/verification-log.md: it was taken from a third-party archive of Pons' verified explorer sources, because
// the official docs render their address table client-side and neither the docs host, the chain RPC nor the
// explorer was reachable from the build environment. Until an entry is re-checked against the chain and flipped
// to verified, the app shows the launchpad as not available on that network and never calls the address.
// On 4663 the factory and router (L1) were re-checked against the chain on 2026-12-15 and are verified.

export const PONS_SOURCES = {
  docs: "https://docs.ponsfamily.com/v2",
  app: "https://www.ponsfamily.com/launchpad",
  addressArchive: "https://github.com/imDev2023/robinhood-chain-resources/blob/main/launchpads/pons/contracts/ADDRESSES.md",
  sitemapArchive:
    "https://github.com/imDev2023/robinhood-chain-resources/blob/main/launchpads/pons/_raw/ponsfamily-sitemap-urls.txt",
  /** DEX Screener capture of Robinhood Chain pools (2026-09-19) naming cbBTC as a v4 quote asset. */
  cbBtcArchive:
    "https://github.com/imDev2023/robinhood-chain-resources/blob/main/robinhood-chain/_raw/pools-2026-09-19/pairs.json",
} as const;

export interface PonsDeployment {
  /** Name of the protocol as shown to users (honesty: we name the launchpad we route to). */
  protocol: string;
  /** PonsV2LaunchFactory: launchToken, getLaunchedToken, launch configs and fee. */
  factory: Sourced<`0x${string}`>;
  /** PonsV2LaunchAndBuy: optional launch-plus-first-buy router (the factory's trusted forwarder). */
  launchAndBuy: Sourced<`0x${string}`>;
  /**
   * The BTC ERC-20 every launch from this app is paired with (Pons `pairToken`). Its symbol and decimals are read
   * from the token, and Pons' approval and economics for it from the factory, at runtime; none is stored here.
   */
  btcPair: Sourced<`0x${string}`>;
  /** Pons' own page for a token is `${tokenPageBase}/${tokenAddress}`. */
  tokenPageBase: Sourced<string>;
}

const asOf = "2026-09-02";

export const PONS: Record<number, PonsDeployment | null> = {
  4663: {
    protocol: "Pons v2",
    factory: {
      value: "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e",
      sourceUrl: PONS_SOURCES.addressArchive,
      asOf: "2026-12-15",
      verified: true,
      vItem: "L1",
    },
    launchAndBuy: {
      value: "0xe33E9E479dF8802cb0866d5d05258bEc4cF62948",
      sourceUrl: PONS_SOURCES.addressArchive,
      asOf: "2026-12-15",
      verified: true,
      vItem: "L1",
    },
    // cbBTC ("Coinbase Wrapped BTC"). The archive's other candidate, WBTC 0xF6D226f9…e1bA, is listed by its source
    // under Merlin (chain 4200), not Robinhood Chain, and is rejected in L7.
    btcPair: {
      value: "0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4",
      sourceUrl: PONS_SOURCES.cbBtcArchive,
      asOf: "2026-12-15",
      verified: true,
      vItem: "L7",
    },
    tokenPageBase: {
      value: "https://www.ponsfamily.com/launchpad",
      sourceUrl: PONS_SOURCES.sitemapArchive,
      asOf,
      verified: false,
      vItem: "L2",
    },
  },
  // Pons publishes no test-network addresses (its docs offer early access on request only).
  46630: null,
};

/** [DEFAULT] UI starting values for the launch and token pages. Design choices, not facts about Pons. */
export const LAUNCH_DEFAULTS = {
  /** Price tolerance pre-filled for curve trades and the first buy, in bps. The user can change it per trade. */
  toleranceBps: 100,
  /** Highest tolerance the page accepts, in bps. */
  maxToleranceBps: 2_000,
  /** Launches shown per page of the list. */
  pageSize: 12,
} as const;
