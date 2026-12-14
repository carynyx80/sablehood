// Server-side quoting against a verified Uniswap QuoterV2 (spec 5 / 11.4). All candidate routes are quoted
// at ONE pinned block so the browser can re-check the chosen route with the same call at the same block.
import { concat, decodeFunctionResult, encodeFunctionData, getAddress, isAddress, numberToHex, type Address, type Hex } from "viem";
import type { SpotVenue } from "./config/spot";

export const QUOTER_V2_ABI = [
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [{ name: "path", type: "bytes" }, { name: "amountIn", type: "uint256" }],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export interface Route {
  tokens: Address[];
  fees: number[];
}

/** Uniswap v3 path: token0 ‖ fee0 (uint24) ‖ token1 ‖ fee1 ‖ token2 ... */
export function encodePath(r: Route): Hex {
  if (r.tokens.length !== r.fees.length + 1) throw new Error("path shape");
  const parts: Hex[] = [r.tokens[0]!];
  r.fees.forEach((f, i) => parts.push(numberToHex(f, { size: 3 }), r.tokens[i + 1]!));
  return concat(parts);
}

/** Direct routes over every fee tier, plus 2-hop routes through each hub. */
export function candidateRoutes(tokenIn: Address, tokenOut: Address, venue: Pick<SpotVenue, "feeTiers" | "hubs">): Route[] {
  const out: Route[] = [];
  for (const f of venue.feeTiers) out.push({ tokens: [tokenIn, tokenOut], fees: [f] });
  for (const hub of venue.hubs) {
    if (hub.toLowerCase() === tokenIn.toLowerCase() || hub.toLowerCase() === tokenOut.toLowerCase()) continue;
    for (const f1 of venue.feeTiers) for (const f2 of venue.feeTiers) out.push({ tokens: [tokenIn, hub, tokenOut], fees: [f1, f2] });
  }
  return out;
}

export interface QuoteCall {
  call(args: { to: Address; data: Hex; blockNumber: bigint }): Promise<Hex | undefined>;
  blockNumber(): Promise<bigint>;
}

export type QuoteResult =
  | { status: 501; body: { error: "not-configured"; detail: string } }
  | { status: 400; body: { error: string } }
  | { status: 404; body: { error: "no-route"; blockNumber: string } }
  | {
      status: 200;
      body: {
        blockNumber: string;
        venue: string;
        quoter: Address;
        best: { path: Hex; tokens: Address[]; fees: number[]; amountOut: string; gasEstimate: string };
        routes: { path: Hex; amountOut: string | null; gasEstimate: string | null }[];
      };
    };

export async function quote(
  venues: SpotVenue[],
  q: { tokenIn?: string; tokenOut?: string; amountIn?: string },
  rpc: QuoteCall | null,
): Promise<QuoteResult> {
  const venue = venues.find((v) => v.quoterV2.verified);
  if (!venue || !rpc) {
    return { status: 501, body: { error: "not-configured", detail: "no verified quoter for this chain (V19); quotes are unavailable" } };
  }
  if (!q.tokenIn || !q.tokenOut || !isAddress(q.tokenIn) || !isAddress(q.tokenOut)) return { status: 400, body: { error: "invalid-token" } };
  if (!q.amountIn || !/^[1-9]\d{0,77}$/.test(q.amountIn)) return { status: 400, body: { error: "invalid-amount" } };
  const allowed = new Set(venue.tokens.map((t) => t.toLowerCase()));
  if (!allowed.has(q.tokenIn.toLowerCase()) || !allowed.has(q.tokenOut.toLowerCase())) return { status: 400, body: { error: "token-not-allowlisted" } };
  const amountIn = BigInt(q.amountIn);
  const blockNumber = await rpc.blockNumber();
  const routes = candidateRoutes(getAddress(q.tokenIn), getAddress(q.tokenOut), venue);
  const results = await Promise.all(
    routes.map(async (r) => {
      const path = encodePath(r);
      try {
        const ret = await rpc.call({ to: venue.quoterV2.value, data: encodeFunctionData({ abi: QUOTER_V2_ABI, functionName: "quoteExactInput", args: [path, amountIn] }), blockNumber });
        if (!ret) return { r, path, amountOut: null, gas: null };
        const [amountOut, , , gas] = decodeFunctionResult({ abi: QUOTER_V2_ABI, functionName: "quoteExactInput", data: ret });
        return { r, path, amountOut, gas };
      } catch {
        return { r, path, amountOut: null, gas: null }; // pool missing or no liquidity on this route
      }
    }),
  );
  const ok = results.filter((x): x is typeof x & { amountOut: bigint; gas: bigint } => x.amountOut !== null && x.amountOut > 0n);
  if (!ok.length) return { status: 404, body: { error: "no-route", blockNumber: blockNumber.toString() } };
  const best = ok.reduce((a, b) => (b.amountOut > a.amountOut ? b : a));
  return {
    status: 200,
    body: {
      blockNumber: blockNumber.toString(),
      venue: venue.name,
      quoter: venue.quoterV2.value,
      best: { path: best.path, tokens: best.r.tokens, fees: best.r.fees, amountOut: best.amountOut.toString(), gasEstimate: best.gas.toString() },
      routes: results.map((x) => ({ path: x.path, amountOut: x.amountOut?.toString() ?? null, gasEstimate: x.gas?.toString() ?? null })),
    },
  };
}
