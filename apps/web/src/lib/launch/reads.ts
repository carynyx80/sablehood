// Chain snapshots for /launch and /launch/<token>, read at one block for the dual-read helper (src/lib/dualRead.ts).
// Every figure comes from Pons' contracts, the BTC pair token or our LaunchRegistry; nothing is cached or derived
// off chain beyond the curve arithmetic in ./math.ts. The quote asset's symbol and decimals are always read from
// the token itself, never assumed.
import { LaunchRegistryAbi } from "@sablehood/abi";
import { zeroAddress, type PublicClient } from "viem";
import { erc20Abi, ponsCurveAbi, ponsFactoryAbi, ponsTokenAbi } from "./abi";
import { activeChain } from "../viemChains";
import { progressBps, reservedFor, spotPriceX18, type CurveState } from "./math";

type Client = Pick<PublicClient, "readContract" | "getBalance" | "getBlock">;
type Address = `0x${string}`;

export interface LaunchAddresses {
  factory: Address;
  launchAndBuy: Address;
  /** The BTC pair token every launch from this app uses. */
  btc: Address;
  registry: Address;
}

/** A launch's quote asset as read from chain: native ETH when the pair token is the zero address. */
export interface QuoteAsset {
  token: Address;
  native: boolean;
  symbol: string;
  decimals: number;
}

/** The chain's native coin, which Pons denotes by the zero pair token. */
export const NATIVE: QuoteAsset = { token: zeroAddress, native: true, symbol: activeChain.nativeCurrency.symbol, decimals: activeChain.nativeCurrency.decimals };

export async function readQuoteAsset(c: Client, token: Address, blockNumber: bigint): Promise<QuoteAsset> {
  if (token === zeroAddress) return NATIVE;
  const [symbol, decimals] = await Promise.all([
    c.readContract({ address: token, abi: erc20Abi, functionName: "symbol", blockNumber }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "decimals", blockNumber }),
  ]);
  return { token, native: false, symbol, decimals };
}

/** Pons' standing for the BTC pair token, read from the factory and the token. */
export interface BtcPair extends QuoteAsset {
  /** factory.approvedPairTokens(btc) */
  approved: boolean;
  /** factory.pairTokenEconomics(btc), in the BTC token's own units. */
  phantomQuote: bigint;
  graduationThreshold: bigint;
  economicsDecimals: number;
}

/** A launch against the BTC token may be offered only when Pons approves it with nonzero, consistent economics. */
export function btcPairUsable(p: BtcPair): boolean {
  return p.approved && p.phantomQuote > 0n && p.graduationThreshold > 0n && p.economicsDecimals === p.decimals;
}

export interface LaunchTerms {
  /** Native-value launch fee (factory.launchFee()). */
  launchFee: bigint;
  btc: BtcPair;
  /** Lowest enabled launch config with BTC economics, or null when Pons has none open or BTC is not usable. */
  config: {
    id: bigint;
    supply: bigint;
    curveFeeBps: bigint;
    economics: Address;
  } | null;
  maxCreatorTaxBps: bigint;
  /** canLaunch(account), or null when no wallet is connected. */
  canLaunch: boolean | null;
  /** Whether Pons' factory names our configured launch-and-buy router as its trusted forwarder. */
  routerMatches: boolean;
  registryFactoryMatches: boolean;
  /** Whether our registry is bound to the same BTC token as this build. */
  registryPairMatches: boolean;
  registrationWindow: bigint;
  account: {
    /** Native balance (pays the launch fee). */
    native: bigint;
    /** BTC token balance (pays a first buy). */
    btc: bigint;
    /** BTC allowance granted to the launch-and-buy router (it pulls a first buy from the wallet). */
    btcRouterAllowance: bigint;
  } | null;
}

export async function readBtcPair(c: Client, factory: Address, btc: Address, blockNumber: bigint): Promise<BtcPair> {
  const f = { address: factory, abi: ponsFactoryAbi, blockNumber } as const;
  const [asset, approved, econ] = await Promise.all([
    readQuoteAsset(c, btc, blockNumber),
    c.readContract({ ...f, functionName: "approvedPairTokens", args: [btc] }),
    c.readContract({ ...f, functionName: "pairTokenEconomics", args: [btc] }),
  ]);
  return { ...asset, approved, phantomQuote: econ[0], graduationThreshold: econ[1], economicsDecimals: econ[2] };
}

export async function readTerms(c: Client, a: LaunchAddresses, account: Address | null, blockNumber: bigint): Promise<LaunchTerms> {
  const f = { address: a.factory, abi: ponsFactoryAbi, blockNumber } as const;
  const r = { address: a.registry, abi: LaunchRegistryAbi, blockNumber } as const;
  const b = { address: a.btc, abi: erc20Abi, blockNumber } as const;
  const [launchFee, count, maxCreatorTaxBps, forwarder, regFactory, regPair, window, btc, can, acct] = await Promise.all([
    c.readContract({ ...f, functionName: "launchFee" }),
    c.readContract({ ...f, functionName: "launchConfigCount" }),
    c.readContract({ ...f, functionName: "maxCreatorTaxBps" }),
    c.readContract({ ...f, functionName: "launchForwarder" }),
    c.readContract({ ...r, functionName: "ponsFactory" }),
    c.readContract({ ...r, functionName: "pairToken" }),
    c.readContract({ ...r, functionName: "registrationWindow" }),
    readBtcPair(c, a.factory, a.btc, blockNumber),
    account ? c.readContract({ ...f, functionName: "canLaunch", args: [account] }) : Promise.resolve(null),
    account
      ? Promise.all([
          c.getBalance({ address: account, blockNumber }),
          c.readContract({ ...b, functionName: "balanceOf", args: [account] }),
          c.readContract({ ...b, functionName: "allowance", args: [account, a.launchAndBuy] }),
        ])
      : Promise.resolve(null),
  ]);
  let config: LaunchTerms["config"] = null;
  if (btcPairUsable(btc)) {
    for (let id = 0n; id < count; id++) {
      const cfg = await c.readContract({ ...f, functionName: "getLaunchConfig", args: [id] });
      if (!cfg.enabled) continue;
      const economics = await c.readContract({ ...f, functionName: "previewLaunchEconomics", args: [id, a.btc] });
      config = { id, supply: cfg.supply, curveFeeBps: cfg.curveFeeBps, economics };
      break;
    }
  }
  return {
    launchFee,
    btc,
    config,
    maxCreatorTaxBps,
    canLaunch: can,
    routerMatches: forwarder.toLowerCase() === a.launchAndBuy.toLowerCase(),
    registryFactoryMatches: regFactory.toLowerCase() === a.factory.toLowerCase(),
    registryPairMatches: regPair.toLowerCase() === a.btc.toLowerCase(),
    registrationWindow: window,
    account: acct ? { native: acct[0], btc: acct[1], btcRouterAllowance: acct[2] } : null,
  };
}

/** Tokens sold on the curve for a BTC-paired launch (supply minus the pool's reserved allocation). */
export function sellableAtLaunch(t: LaunchTerms): bigint | null {
  if (!t.config) return null;
  return t.config.supply - reservedFor(t.config.supply, t.btc.phantomQuote, t.btc.graduationThreshold);
}

/** Whether every live condition for signing a launch holds (the dual read must also agree; see canSign). */
export function launchOpen(t: LaunchTerms): boolean {
  return t.registryFactoryMatches && t.registryPairMatches && btcPairUsable(t.btc) && t.config !== null && t.canLaunch === true;
}

export interface CurveSnapshot extends CurveState {
  launchSupply: bigint;
  reservedTokens: bigint;
  realQuoteReserve: bigint;
  graduationThreshold: bigint;
  readyToGraduate: boolean;
  graduated: boolean;
  launchedAt: bigint;
  progressBps: bigint;
}

async function readCurve(c: Client, curve: Address, blockNumber: bigint): Promise<CurveSnapshot> {
  const k = { address: curve, abi: ponsCurveAbi, blockNumber } as const;
  const [reserves, sellable, reserved, supply, real, threshold, feeBps, taxBps, ready, graduated, launchedAt] = await Promise.all([
    c.readContract({ ...k, functionName: "getReserves" }),
    c.readContract({ ...k, functionName: "sellableTokens" }),
    c.readContract({ ...k, functionName: "reservedTokens" }),
    c.readContract({ ...k, functionName: "launchSupply" }),
    c.readContract({ ...k, functionName: "realQuoteReserve" }),
    c.readContract({ ...k, functionName: "graduationThreshold" }),
    c.readContract({ ...k, functionName: "feeBps" }),
    c.readContract({ ...k, functionName: "creatorTaxBps" }),
    c.readContract({ ...k, functionName: "readyToGraduate" }),
    c.readContract({ ...k, functionName: "graduated" }),
    c.readContract({ ...k, functionName: "launchedAt" }),
  ]);
  return {
    quoteReserve: reserves[0],
    tokenReserve: reserves[1],
    sellableTokens: sellable,
    feeBps,
    creatorTaxBps: taxBps,
    launchSupply: supply,
    reservedTokens: reserved,
    realQuoteReserve: real,
    graduationThreshold: threshold,
    readyToGraduate: ready,
    graduated,
    launchedAt,
    progressBps: progressBps(supply, reserved, sellable),
  };
}

export interface LaunchCard {
  token: Address;
  name: string;
  symbol: string;
  decimals: number;
  creator: Address;
  /** The launch's quote asset, read from Pons' record and the asset itself. */
  quote: QuoteAsset;
  phase: number;
  curve: CurveSnapshot;
  /** Quote per whole token, raw quote units scaled by 10^PRICE_EXTRA_DECIMALS (see math.spotPriceX18). */
  priceX18: bigint;
}

async function readCard(c: Client, a: LaunchAddresses, token: Address, blockNumber: bigint): Promise<LaunchCard> {
  const t = { address: token, abi: ponsTokenAbi, blockNumber } as const;
  const [rec, name, symbol, decimals] = await Promise.all([
    c.readContract({ address: a.factory, abi: ponsFactoryAbi, functionName: "getLaunchedToken", args: [token], blockNumber }),
    c.readContract({ ...t, functionName: "name" }),
    c.readContract({ ...t, functionName: "symbol" }),
    c.readContract({ ...t, functionName: "decimals" }),
  ]);
  const [curve, quote] = await Promise.all([readCurve(c, rec.curve, blockNumber), readQuoteAsset(c, rec.pairToken, blockNumber)]);
  return {
    token,
    name,
    symbol,
    decimals,
    creator: rec.deployer,
    quote,
    phase: rec.phase,
    curve,
    priceX18: spotPriceX18(curve.quoteReserve, curve.tokenReserve, decimals),
  };
}

export interface ListPage {
  total: bigint;
  cards: LaunchCard[];
}

/** Newest `limit` listed launches (newest first). */
export async function readListPage(c: Client, a: LaunchAddresses, limit: bigint, blockNumber: bigint): Promise<ListPage> {
  const total = await c.readContract({ address: a.registry, abi: LaunchRegistryAbi, functionName: "launchCount", blockNumber });
  const n = total < limit ? total : limit;
  const page = n === 0n ? [] : await c.readContract({ address: a.registry, abi: LaunchRegistryAbi, functionName: "launches", args: [total - n, n], blockNumber });
  const cards = await Promise.all([...page].reverse().map((tok) => readCard(c, a, tok, blockNumber)));
  return { total, cards };
}

export interface TokenView {
  listed: boolean;
  card: LaunchCard | null;
  description: string;
  logo: string;
  socials: { twitter: string; telegram: string; discord: string; website: string; farcaster: string } | null;
  curveAddress: Address | null;
  account: {
    /** Balance of the launch's quote asset (the BTC token, or native ETH for a native launch). */
    quote: bigint;
    /** Quote-asset allowance to the curve (an ERC-20 buy is pulled by the curve). Unused for a native launch. */
    quoteAllowance: bigint;
    tokens: bigint;
    /** Launch-token allowance to the curve (a sell is pulled by the curve). */
    allowance: bigint;
    snipeBps: bigint;
  } | null;
}

export async function readTokenView(c: Client, a: LaunchAddresses, token: Address, account: Address | null, blockNumber: bigint): Promise<TokenView> {
  const listed = await c.readContract({ address: a.registry, abi: LaunchRegistryAbi, functionName: "isRegistered", args: [token], blockNumber });
  if (!listed) return { listed, card: null, description: "", logo: "", socials: null, curveAddress: null, account: null };
  const t = { address: token, abi: ponsTokenAbi, blockNumber } as const;
  const [entry, card, description, logo, socials] = await Promise.all([
    c.readContract({ address: a.registry, abi: LaunchRegistryAbi, functionName: "entryOf", args: [token], blockNumber }),
    readCard(c, a, token, blockNumber),
    c.readContract({ ...t, functionName: "description" }),
    c.readContract({ ...t, functionName: "logo" }),
    c.readContract({ ...t, functionName: "socials" }),
  ]);
  const curveAddress = entry.curve;
  let acct: TokenView["account"] = null;
  if (account) {
    const q = card.quote;
    const [quote, quoteAllowance, tokens, allowance, snipeBps] = await Promise.all([
      q.native ? c.getBalance({ address: account, blockNumber }) : c.readContract({ address: q.token, abi: erc20Abi, functionName: "balanceOf", args: [account], blockNumber }),
      q.native ? Promise.resolve(0n) : c.readContract({ address: q.token, abi: erc20Abi, functionName: "allowance", args: [account, curveAddress], blockNumber }),
      c.readContract({ ...t, functionName: "balanceOf", args: [account] }),
      c.readContract({ ...t, functionName: "allowance", args: [account, curveAddress] }),
      c.readContract({ address: curveAddress, abi: ponsCurveAbi, functionName: "currentSnipeTaxBps", args: [account], blockNumber }),
    ]);
    acct = { quote, quoteAllowance, tokens, allowance, snipeBps };
  }
  const [twitter, telegram, discord, website, farcaster] = socials;
  return { listed, card, description, logo, socials: { twitter, telegram, discord, website, farcaster }, curveAddress, account: acct };
}
