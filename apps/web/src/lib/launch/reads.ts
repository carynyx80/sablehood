// Chain snapshots for /launch and /launch/<token>, read at one block for the dual-read helper (src/lib/dualRead.ts).
// Every figure comes from Pons' contracts or from our LaunchRegistry; nothing is cached or derived off chain
// beyond the curve arithmetic in ./math.ts.
import { LaunchRegistryAbi } from "@sablehood/abi";
import { zeroAddress, type PublicClient } from "viem";
import { ponsCurveAbi, ponsFactoryAbi, ponsTokenAbi } from "./abi";
import { progressBps, reservedFor, spotPrice, type CurveState } from "./math";

type Client = Pick<PublicClient, "readContract" | "getBalance" | "getBlock">;
type Address = `0x${string}`;

export interface LaunchAddresses {
  factory: Address;
  launchAndBuy: Address;
  registry: Address;
}

export interface LaunchTerms {
  launchFee: bigint;
  /** Lowest enabled launch config, or null when Pons has none open. */
  config: {
    id: bigint;
    supply: bigint;
    curveFeeBps: bigint;
    phantomQuote: bigint;
    graduationThreshold: bigint;
    economics: Address;
  } | null;
  maxCreatorTaxBps: bigint;
  /** canLaunch(account), or null when no wallet is connected. */
  canLaunch: boolean | null;
  /** Whether Pons' factory names our configured launch-and-buy router as its trusted forwarder. */
  routerMatches: boolean;
  registryFactoryMatches: boolean;
  registrationWindow: bigint;
  accountBalance: bigint | null;
}

export async function readTerms(c: Client, a: LaunchAddresses, account: Address | null, blockNumber: bigint): Promise<LaunchTerms> {
  const f = { address: a.factory, abi: ponsFactoryAbi, blockNumber } as const;
  const r = { address: a.registry, abi: LaunchRegistryAbi, blockNumber } as const;
  const [launchFee, count, maxCreatorTaxBps, forwarder, regFactory, window, can, bal] = await Promise.all([
    c.readContract({ ...f, functionName: "launchFee" }),
    c.readContract({ ...f, functionName: "launchConfigCount" }),
    c.readContract({ ...f, functionName: "maxCreatorTaxBps" }),
    c.readContract({ ...f, functionName: "launchForwarder" }),
    c.readContract({ ...r, functionName: "ponsFactory" }),
    c.readContract({ ...r, functionName: "registrationWindow" }),
    account ? c.readContract({ ...f, functionName: "canLaunch", args: [account] }) : Promise.resolve(null),
    account ? c.getBalance({ address: account, blockNumber }) : Promise.resolve(null),
  ]);
  let config: LaunchTerms["config"] = null;
  for (let id = 0n; id < count; id++) {
    const cfg = await c.readContract({ ...f, functionName: "getLaunchConfig", args: [id] });
    if (!cfg.enabled) continue;
    const economics = await c.readContract({ ...f, functionName: "previewLaunchEconomics", args: [id, zeroAddress] });
    config = { id, supply: cfg.supply, curveFeeBps: cfg.curveFeeBps, phantomQuote: cfg.phantomQuote, graduationThreshold: cfg.graduationThreshold, economics };
    break;
  }
  return {
    launchFee,
    config,
    maxCreatorTaxBps,
    canLaunch: can,
    routerMatches: forwarder.toLowerCase() === a.launchAndBuy.toLowerCase(),
    registryFactoryMatches: regFactory.toLowerCase() === a.factory.toLowerCase(),
    registrationWindow: window,
    accountBalance: bal,
  };
}

/** Tokens sold on the curve for a terms snapshot (supply minus the pool's reserved allocation). */
export function sellableAtLaunch(t: LaunchTerms): bigint | null {
  if (!t.config) return null;
  return t.config.supply - reservedFor(t.config.supply, t.config.phantomQuote, t.config.graduationThreshold);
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
  pairToken: Address;
  phase: number;
  curve: CurveSnapshot;
  /** Quote (ETH, 18 decimals) per whole token. */
  price: bigint;
}

async function readCard(c: Client, a: LaunchAddresses, token: Address, blockNumber: bigint): Promise<LaunchCard> {
  const t = { address: token, abi: ponsTokenAbi, blockNumber } as const;
  const [rec, name, symbol, decimals] = await Promise.all([
    c.readContract({ address: a.factory, abi: ponsFactoryAbi, functionName: "getLaunchedToken", args: [token], blockNumber }),
    c.readContract({ ...t, functionName: "name" }),
    c.readContract({ ...t, functionName: "symbol" }),
    c.readContract({ ...t, functionName: "decimals" }),
  ]);
  const curve = await readCurve(c, rec.curve, blockNumber);
  return {
    token,
    name,
    symbol,
    decimals,
    creator: rec.deployer,
    pairToken: rec.pairToken,
    phase: rec.phase,
    curve,
    price: spotPrice(curve.quoteReserve, curve.tokenReserve, decimals),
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
    eth: bigint;
    tokens: bigint;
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
    const [eth, tokens, allowance, snipeBps] = await Promise.all([
      c.getBalance({ address: account, blockNumber }),
      c.readContract({ ...t, functionName: "balanceOf", args: [account] }),
      c.readContract({ ...t, functionName: "allowance", args: [account, curveAddress] }),
      c.readContract({ address: curveAddress, abi: ponsCurveAbi, functionName: "currentSnipeTaxBps", args: [account], blockNumber }),
    ]);
    acct = { eth, tokens, allowance, snipeBps };
  }
  const [twitter, telegram, discord, website, farcaster] = socials;
  return { listed, card, description, logo, socials: { twitter, telegram, discord, website, farcaster }, curveAddress, account: acct };
}
