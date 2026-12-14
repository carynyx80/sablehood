import { decodeFunctionData } from "viem";
import { describe, expect, it } from "vitest";
import { risk } from "@/config";
import {
  approvalAmount,
  checkSlippage,
  deviationBps,
  encodePath,
  enumerateRoutes,
  minReceived,
  needsDeviationConfirm,
  percentToBps,
  priceImpactBps,
  Q96,
  rawPriceX18FromSqrt,
  routeMidPriceX18,
  selectBestRoute,
  sortTokens,
  swapDeadline,
  type QuotedRoute,
  type Route,
} from "@/lib/spot/math";
import { buildSwapCalldata, swapRouter02Abi } from "@/lib/spot/swap";

const A = "0x1111111111111111111111111111111111111111" as const;
const B = "0x2222222222222222222222222222222222222222" as const;
const H = "0x3333333333333333333333333333333333333333" as const;
const ONE = 10n ** 18n;

describe("prices", () => {
  it("sorts pool tokens by address", () => {
    expect(sortTokens(B, A)).toEqual([A, B]);
    expect(sortTokens(A, B)).toEqual([A, B]);
  });

  it("derives raw prices from sqrtPriceX96 in both directions", () => {
    expect(rawPriceX18FromSqrt(Q96, true)).toBe(ONE);
    expect(rawPriceX18FromSqrt(2n * Q96, true)).toBe(4n * ONE);
    expect(rawPriceX18FromSqrt(2n * Q96, false)).toBe(ONE / 4n);
    expect(() => rawPriceX18FromSqrt(0n, true)).toThrow(RangeError);
  });

  it("multiplies hop prices along a route", () => {
    expect(routeMidPriceX18([2n * ONE, 3n * ONE])).toBe(6n * ONE);
    expect(routeMidPriceX18([])).toBe(ONE);
  });
});

describe("impact, minimum received, slippage", () => {
  it("computes price impact against the pre-trade mid price", () => {
    expect(priceImpactBps(1000n, 990n, ONE)).toBe(100n);
    expect(priceImpactBps(1000n, 1000n, ONE)).toBe(0n);
    expect(priceImpactBps(1000n, 1200n, ONE)).toBe(0n);
    expect(priceImpactBps(1000n, 1500n, 2n * ONE)).toBe(2500n);
  });

  it("rounds the minimum received down", () => {
    expect(minReceived(10_000n, 50)).toBe(9_950n);
    expect(minReceived(999n, 50)).toBe(994n);
    expect(() => minReceived(10_000n, 0)).toThrow(RangeError);
  });

  it("enforces the configured slippage bounds", () => {
    const { min, max } = risk.spot.slippageBps;
    expect(checkSlippage(min - 1)).toEqual({ ok: false, reason: "below-min" });
    expect(checkSlippage(max + 1)).toEqual({ ok: false, reason: "above-max" });
    expect(checkSlippage(1.5)).toEqual({ ok: false, reason: "not-integer" });
    expect(checkSlippage(risk.spot.slippageBps.value)).toEqual({ ok: true, warn: false });
    expect(checkSlippage(risk.spot.slippageWarnAboveBps + 1)).toEqual({ ok: true, warn: true });
  });

  it("parses percentages with up to two decimals", () => {
    expect(percentToBps("0.5")).toBe(50);
    expect(percentToBps("1")).toBe(100);
    expect(percentToBps("0.05")).toBe(5);
    expect(percentToBps(" 2.25 ")).toBe(225);
    for (const bad of ["", "1.234", "abc", "-1", "100"]) expect(percentToBps(bad)).toBeNull();
  });

  it("sets the deadline from config", () => {
    expect(swapDeadline(1_000.9)).toBe(BigInt(1_000 + risk.spot.deadlineSec.value));
    expect(swapDeadline(0, 60)).toBe(60n);
  });

  it("asks for confirmation above the oracle deviation threshold", () => {
    expect(deviationBps(103n, 100n)).toBe(300n);
    expect(deviationBps(97n, 100n)).toBe(300n);
    const limit = BigInt(risk.spot.maxOracleDeviationBps.value);
    expect(needsDeviationConfirm(limit)).toBe(false);
    expect(needsDeviationConfirm(limit + 1n)).toBe(true);
    expect(() => deviationBps(1n, 0n)).toThrow(RangeError);
  });

  it("approves the exact amount, and only when needed", () => {
    expect(approvalAmount(0n, 500n)).toBe(500n);
    expect(approvalAmount(499n, 500n)).toBe(500n);
    expect(approvalAmount(500n, 500n)).toBeNull();
  });
});

describe("routing", () => {
  const direct: Route = { hops: [{ tokenIn: A, tokenOut: B, fee: 3000 }] };
  const viaHub: Route = {
    hops: [
      { tokenIn: A, tokenOut: H, fee: 500 },
      { tokenIn: H, tokenOut: B, fee: 3000 },
    ],
  };
  const q = (route: Route, amountOut: bigint, gasEstimate: bigint): QuotedRoute => ({
    route,
    amountIn: 1_000n,
    amountOut,
    gasEstimate,
    midPriceX18: ONE,
  });

  it("enumerates direct and one-hub routes over existing pools", () => {
    const pools = new Set([`${A}-${B}-3000`, `${A}-${H}-500`, `${H}-${B}-3000`]);
    const exists = (a: string, b: string, fee: number) => pools.has(`${a}-${b}-${fee}`) || pools.has(`${b}-${a}-${fee}`);
    const routes = enumerateRoutes(A, B, [H, A], [500, 3000], exists);
    expect(routes).toEqual([direct, viaHub]);
    expect(enumerateRoutes(A, A, [H], [500], () => true)).toEqual([]);
  });

  it("picks the best output net of gas", () => {
    expect(selectBestRoute([])).toBeNull();
    expect(selectBestRoute([q(direct, 0n, 1n)])).toBeNull();
    expect(selectBestRoute([q(direct, 990n, 100n), q(viaHub, 995n, 200n)])!.route).toBe(viaHub);
    // With gas priced in output units the cheaper route wins.
    expect(selectBestRoute([q(direct, 990n, 100n), q(viaHub, 995n, 200n)], (g) => g / 10n)!.route).toBe(direct);
    // Ties go to lower gas, then fewer hops.
    expect(selectBestRoute([q(viaHub, 990n, 100n), q(direct, 990n, 90n)])!.route).toBe(direct);
    expect(selectBestRoute([q(viaHub, 990n, 100n), q(direct, 990n, 100n)])!.route).toBe(direct);
  });

  it("encodes Uniswap v3 paths", () => {
    expect(encodePath(direct)).toBe(`0x${"11".repeat(20)}000bb8${"22".repeat(20)}`);
    expect(encodePath(viaHub)).toBe(`0x${"11".repeat(20)}0001f4${"33".repeat(20)}000bb8${"22".repeat(20)}`);
    expect(() => encodePath({ hops: [] })).toThrow(RangeError);
    expect(() =>
      encodePath({
        hops: [
          { tokenIn: A, tokenOut: H, fee: 500 },
          { tokenIn: B, tokenOut: A, fee: 500 },
        ],
      }),
    ).toThrow(/contiguous/);
    expect(() => encodePath({ hops: [{ tokenIn: A, tokenOut: B, fee: 2 ** 24 }] })).toThrow(/uint24/);
  });
});

describe("swap calldata", () => {
  const args = { route: { hops: [{ tokenIn: A, tokenOut: B, fee: 3000 }] }, recipient: H, amountIn: 1_000n, amountOutMinimum: 995n, deadline: 1_700_000_600n };

  it("wraps exactInput in multicall(deadline, …)", () => {
    const data = buildSwapCalldata(args);
    expect(data.slice(0, 10)).toBe("0x5ae401dc");
    const outer = decodeFunctionData({ abi: swapRouter02Abi, data });
    expect(outer.functionName).toBe("multicall");
    const [deadline, calls] = outer.args as readonly [bigint, readonly `0x${string}`[]];
    expect(deadline).toBe(args.deadline);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(0, 10)).toBe("0xb858183f");
    const inner = decodeFunctionData({ abi: swapRouter02Abi, data: calls[0]! });
    expect(inner.functionName).toBe("exactInput");
    const [p] = inner.args as readonly [{ path: string; recipient: string; amountIn: bigint; amountOutMinimum: bigint }];
    expect(p.path).toBe(encodePath(args.route));
    expect(p.recipient.toLowerCase()).toBe(H);
    expect(p.amountIn).toBe(1_000n);
    expect(p.amountOutMinimum).toBe(995n);
  });

  it("refuses a zero minimum or zero input", () => {
    expect(() => buildSwapCalldata({ ...args, amountOutMinimum: 0n })).toThrow(RangeError);
    expect(() => buildSwapCalldata({ ...args, amountIn: 0n })).toThrow(RangeError);
  });
});
