// On-chain quoting for the spot desk. Pools are discovered with factory.getPool, every candidate route is
// quoted with QuoterV2.quoteExactInput (eth_call), and the best one is chosen by selectBestRoute.
// Nothing here runs unless the venue addresses in the shared config (dex.ts) are verified.

import type { PublicClient } from "viem";
import { DEX, STOCK_TOKENS, TOKENS, type DexConfig, type TokenConfig } from "@/config";
import {
  encodePath,
  enumerateRoutes,
  rawPriceX18FromSqrt,
  routeMidPriceX18,
  selectBestRoute,
  sortTokens,
  type QuotedRoute,
  type Route,
} from "./math";

export const factoryAbi = [
  {
    type: "function",
    name: "getPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "fee", type: "uint24" },
    ],
    outputs: [{ name: "pool", type: "address" }],
  },
] as const;

export const poolAbi = [
  {
    type: "function",
    name: "slot0",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "observationIndex", type: "uint16" },
      { name: "observationCardinality", type: "uint16" },
      { name: "observationCardinalityNext", type: "uint16" },
      { name: "feeProtocol", type: "uint8" },
      { name: "unlocked", type: "bool" },
    ],
  },
] as const;

export const quoterV2Abi = [
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export const erc20Abi = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

const ZERO = "0x0000000000000000000000000000000000000000";

export type DeskBlocker =
  | { code: "no-venue"; vItems: string[] }
  | { code: "venue-unverified"; vItems: string[] }
  | { code: "no-allowlist"; vItems: string[] }
  | { code: "no-quote-tokens"; vItems: string[] };

export interface DeskState {
  venue: DexConfig | null;
  stockTokens: TokenConfig[];
  quoteTokens: TokenConfig[];
  blockers: DeskBlocker[];
}

/** What the desk may trade on this chain, and every reason it cannot yet. */
export function deskState(chainId: number): DeskState {
  const venues = DEX[chainId] ?? [];
  const venue =
    venues.find(
      (v) => v.factory.verified && v.quoterV2.verified && v.swapRouter02.verified,
    ) ?? null;
  const stockTokens = (STOCK_TOKENS[chainId] ?? []).filter((t) => t.address.verified);
  const quoteTokens = (TOKENS[chainId] ?? []).filter((t) => t.address.verified);
  const blockers: DeskBlocker[] = [];
  if (venues.length === 0) blockers.push({ code: "no-venue", vItems: ["V18", "V19"] });
  else if (!venue) blockers.push({ code: "venue-unverified", vItems: ["V19"] });
  if (stockTokens.length === 0) blockers.push({ code: "no-allowlist", vItems: ["V5"] });
  if (quoteTokens.length === 0) blockers.push({ code: "no-quote-tokens", vItems: ["V2"] });
  return { venue, stockTokens, quoteTokens, blockers };
}

type Reader = Pick<PublicClient, "readContract" | "simulateContract" | "multicall">;

/** Look up every (pair, fee) pool needed for ≤ 2-hop routes and quote each route at one block. */
export async function quoteBestRoute(
  client: Reader,
  venue: DexConfig,
  args: {
    tokenIn: `0x${string}`;
    tokenOut: `0x${string}`;
    amountIn: bigint;
    hubs: `0x${string}`[];
    blockNumber?: bigint;
    gasCostInOut?: (gas: bigint) => bigint | null;
  },
): Promise<{ best: QuotedRoute | null; quotes: QuotedRoute[]; pools: Map<string, `0x${string}`> }> {
  const { tokenIn, tokenOut, amountIn, hubs, blockNumber } = args;
  const tokens = [tokenIn, tokenOut, ...hubs];
  const pairs: { a: `0x${string}`; b: `0x${string}`; fee: number }[] = [];
  for (let i = 0; i < tokens.length; i++)
    for (let j = i + 1; j < tokens.length; j++)
      for (const fee of venue.feeTiers) {
        const [a, b] = sortTokens(tokens[i]!, tokens[j]!);
        if (a.toLowerCase() !== b.toLowerCase()) pairs.push({ a, b, fee });
      }

  const found = await client.multicall({
    allowFailure: true,
    blockNumber,
    contracts: pairs.map((p) => ({
      address: venue.factory.value,
      abi: factoryAbi,
      functionName: "getPool" as const,
      args: [p.a, p.b, p.fee] as const,
    })),
  });
  const pools = new Map<string, `0x${string}`>();
  const key = (a: string, b: string, fee: number) => {
    const [x, y] = sortTokens(a as `0x${string}`, b as `0x${string}`);
    return `${x.toLowerCase()}-${y.toLowerCase()}-${fee}`;
  };
  found.forEach((r, i) => {
    const p = pairs[i]!;
    if (r.status === "success" && r.result && r.result !== ZERO) pools.set(key(p.a, p.b, p.fee), r.result);
  });

  const routes = enumerateRoutes(tokenIn, tokenOut, hubs, venue.feeTiers, (a, b, fee) => pools.has(key(a, b, fee)));
  const quotes: QuotedRoute[] = [];
  for (const route of routes) {
    try {
      const mid = await routeMid(client, route, pools, key, blockNumber);
      const { result } = await client.simulateContract({
        address: venue.quoterV2.value,
        abi: quoterV2Abi,
        functionName: "quoteExactInput",
        args: [encodePath(route), amountIn],
        blockNumber,
      });
      const [amountOut, , , gasEstimate] = result;
      quotes.push({ route, amountIn, amountOut, gasEstimate, midPriceX18: mid });
    } catch {
      // A route that cannot be quoted (no liquidity in range, paused token) is simply not offered.
    }
  }
  return { best: selectBestRoute(quotes, args.gasCostInOut), quotes, pools };
}

async function routeMid(
  client: Reader,
  route: Route,
  pools: Map<string, `0x${string}`>,
  key: (a: string, b: string, fee: number) => string,
  blockNumber?: bigint,
): Promise<bigint> {
  const prices: bigint[] = [];
  for (const h of route.hops) {
    const pool = pools.get(key(h.tokenIn, h.tokenOut, h.fee));
    if (!pool) throw new Error("pool missing");
    const slot0 = await client.readContract({ address: pool, abi: poolAbi, functionName: "slot0", blockNumber });
    const [t0] = sortTokens(h.tokenIn, h.tokenOut);
    prices.push(rawPriceX18FromSqrt(slot0[0], t0.toLowerCase() === h.tokenIn.toLowerCase()));
  }
  return routeMidPriceX18(prices);
}
