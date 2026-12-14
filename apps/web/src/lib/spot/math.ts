// Pure spot-desk math (section 5.2). Integer-only where amounts are involved; floating point only for
// display ratios. All functions are unit-tested.

import { risk } from "@/config";

export const Q96 = 2n ** 96n;
export const BPS = 10_000n;

export interface Hop {
  tokenIn: `0x${string}`;
  tokenOut: `0x${string}`;
  fee: number;
}

export interface Route {
  hops: Hop[];
}

export interface QuotedRoute {
  route: Route;
  amountIn: bigint;
  amountOut: bigint;
  gasEstimate: bigint;
  /** Mid price before the trade, as tokenOut raw units per 1 tokenIn raw unit, scaled by 1e18. */
  midPriceX18: bigint;
}

/** Uniswap v3 sorts pool tokens by address. */
export function sortTokens(a: `0x${string}`, b: `0x${string}`): [`0x${string}`, `0x${string}`] {
  return a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a];
}

/**
 * Raw-unit price of tokenOut per tokenIn, ×1e18, from a pool's sqrtPriceX96.
 * sqrtPriceX96² / 2^192 = token1 raw per token0 raw.
 */
export function rawPriceX18FromSqrt(sqrtPriceX96: bigint, zeroForOne: boolean): bigint {
  if (sqrtPriceX96 <= 0n) throw new RangeError("sqrtPriceX96 must be positive");
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const ONE = 10n ** 18n;
  return zeroForOne ? (priceX192 * ONE) / (Q96 * Q96) : (Q96 * Q96 * ONE) / priceX192;
}

/** Mid price along a route: the product of each hop's mid price (all ×1e18). */
export function routeMidPriceX18(hopPricesX18: bigint[]): bigint {
  const ONE = 10n ** 18n;
  return hopPricesX18.reduce((acc, p) => (acc * p) / ONE, ONE);
}

/**
 * Price impact in bps: how much worse the executed price is than the pre-trade mid price.
 * expectedOut = amountIn × mid; impact = (expectedOut − amountOut) / expectedOut. Never negative.
 */
export function priceImpactBps(amountIn: bigint, amountOut: bigint, midPriceX18: bigint): bigint {
  const expected = (amountIn * midPriceX18) / 10n ** 18n;
  if (expected <= 0n || amountOut >= expected) return 0n;
  return ((expected - amountOut) * BPS) / expected;
}

/** amountOutMinimum: rounded down, so the user never accepts less than the stated tolerance. */
export function minReceived(amountOut: bigint, slippageBps: number): bigint {
  assertSlippage(slippageBps);
  return (amountOut * (BPS - BigInt(slippageBps))) / BPS;
}

export type SlippageCheck = { ok: true; warn: boolean } | { ok: false; reason: "below-min" | "above-max" | "not-integer" };

export function checkSlippage(bps: number): SlippageCheck {
  const { min, max } = risk.spot.slippageBps;
  if (!Number.isInteger(bps)) return { ok: false, reason: "not-integer" };
  if (bps < min) return { ok: false, reason: "below-min" };
  if (bps > max) return { ok: false, reason: "above-max" };
  return { ok: true, warn: bps > risk.spot.slippageWarnAboveBps };
}

function assertSlippage(bps: number) {
  const c = checkSlippage(bps);
  if (!c.ok) throw new RangeError(`slippage ${bps} bps rejected: ${c.reason}`);
}

/** Parse a percentage string ("0.5") into bps (50). Returns null when not a number with ≤ 2 decimals. */
export function percentToBps(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number((f + "00").slice(0, 2));
}

/** Deadline for the router call (unix seconds). */
export function swapDeadline(nowSec: number, deadlineSec: number = risk.spot.deadlineSec.value): bigint {
  return BigInt(Math.floor(nowSec) + deadlineSec);
}

/**
 * Best route: highest amountOut net of estimated gas, with gas converted into output-token raw units
 * by `gasCostInOut` when a conversion is available. Without one, ties on amountOut go to lower gas.
 */
export function selectBestRoute(
  quotes: QuotedRoute[],
  gasCostInOut?: (gasUnits: bigint) => bigint | null,
): QuotedRoute | null {
  let best: QuotedRoute | null = null;
  let bestNet = 0n;
  for (const q of quotes) {
    if (q.amountOut <= 0n) continue;
    const cost = gasCostInOut?.(q.gasEstimate) ?? null;
    const net = cost === null ? q.amountOut : q.amountOut - cost;
    if (
      best === null ||
      net > bestNet ||
      (net === bestNet && q.gasEstimate < best.gasEstimate) ||
      (net === bestNet && q.gasEstimate === best.gasEstimate && q.route.hops.length < best.route.hops.length)
    ) {
      best = q;
      bestNet = net;
    }
  }
  return best;
}

/** |pool − reference| / reference, in bps. Both prices in the same fixed point. */
export function deviationBps(poolPrice: bigint, referencePrice: bigint): bigint {
  if (referencePrice <= 0n) throw new RangeError("reference price must be positive");
  const diff = poolPrice > referencePrice ? poolPrice - referencePrice : referencePrice - poolPrice;
  return (diff * BPS) / referencePrice;
}

/** True when the deviation exceeds the [DEFAULT] 3% and the user must confirm explicitly. */
export function needsDeviationConfirm(devBps: bigint): boolean {
  return devBps > BigInt(risk.spot.maxOracleDeviationBps.value);
}

/** Exact-amount approval: approve only when the current allowance does not cover this swap. */
export function approvalAmount(currentAllowance: bigint, amountIn: bigint): bigint | null {
  return currentAllowance >= amountIn ? null : amountIn;
}

/** Uniswap v3 path encoding: token (20) ‖ fee (3) ‖ token (20) ‖ … */
export function encodePath(route: Route): `0x${string}` {
  if (route.hops.length === 0) throw new RangeError("empty route");
  let hex = route.hops[0]!.tokenIn.slice(2).toLowerCase();
  for (let i = 0; i < route.hops.length; i++) {
    const h = route.hops[i]!;
    if (i > 0 && h.tokenIn.toLowerCase() !== route.hops[i - 1]!.tokenOut.toLowerCase())
      throw new RangeError("route hops are not contiguous");
    if (!Number.isInteger(h.fee) || h.fee < 0 || h.fee >= 2 ** 24) throw new RangeError("fee out of uint24 range");
    hex += h.fee.toString(16).padStart(6, "0") + h.tokenOut.slice(2).toLowerCase();
  }
  return `0x${hex}`;
}

/**
 * Every route of at most two hops from tokenIn to tokenOut over the given fee tiers and hub tokens,
 * keeping only hops for which `poolExists` is true (filled from factory.getPool results).
 */
export function enumerateRoutes(
  tokenIn: `0x${string}`,
  tokenOut: `0x${string}`,
  hubs: `0x${string}`[],
  feeTiers: readonly number[],
  poolExists: (a: `0x${string}`, b: `0x${string}`, fee: number) => boolean,
): Route[] {
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (eq(tokenIn, tokenOut)) return [];
  const routes: Route[] = [];
  for (const fee of feeTiers) if (poolExists(tokenIn, tokenOut, fee)) routes.push({ hops: [{ tokenIn, tokenOut, fee }] });
  for (const hub of hubs) {
    if (eq(hub, tokenIn) || eq(hub, tokenOut)) continue;
    for (const f1 of feeTiers) {
      if (!poolExists(tokenIn, hub, f1)) continue;
      for (const f2 of feeTiers) {
        if (!poolExists(hub, tokenOut, f2)) continue;
        routes.push({
          hops: [
            { tokenIn, tokenOut: hub, fee: f1 },
            { tokenIn: hub, tokenOut, fee: f2 },
          ],
        });
      }
    }
  }
  return routes;
}
