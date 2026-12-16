import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MAX_UINT256, liquidationPrice, maxPayoutReserve, notional, skewFee, withinLeverage } from "@sablehood/perps-math";
import { describe, expect, it } from "vitest";
import { RAW_MARKET_OVERRIDES } from "@/generated/market-overrides";
import { MARKETS } from "@/config";
import { formatLiqPrice, formatPrice, fundingPerHour, ratioPct, satsPerUsd, signedSats, x100 } from "@/lib/perps/format";
import { MAX_EPOCH, leafUsed, localWithdrawDigest } from "@/lib/perps/keys";
import { configuredMarkets, marketBlock, type MarketConfig } from "@/lib/perps/policy";
import type { MarketSnapshot, TradeGlobals } from "@/lib/perps/reads";
import { CANCEL_REASONS, REASON_KEYS, cancelReason, reasonKeys, statusOf } from "@/lib/perps/status";
import { acceptablePrice, liquidationDistanceBps, previewOpen, sizeForLeverage, sizeForNotional } from "@/lib/perps/ticket";

const E18 = 10n ** 18n;

describe("oracle status and reasons", () => {
  it("maps status codes in SableOracle order", () => {
    expect(statusOf(0)).toBe("open");
    expect(statusOf(1)).toBe("closeOnly");
    expect(statusOf(2)).toBe("frozen");
    expect(() => statusOf(3)).toThrow(RangeError);
  });
  it("decodes the reason bitmask lowest bit first and flags unknown bits", () => {
    expect(REASON_KEYS).toHaveLength(13);
    expect(reasonKeys(0n)).toEqual([]);
    expect(reasonKeys(1n << 1n)).toEqual(["stale"]);
    expect(reasonKeys((1n << 5n) | 1n)).toEqual(["configCloseOnly", "marketClosed"]);
    expect(reasonKeys(1n << 12n)).toEqual(["noPrice"]);
    expect(reasonKeys(1n << 13n)).toEqual(["unknown"]);
  });
  it("decodes cancel reasons 0..13", () => {
    expect(CANCEL_REASONS).toHaveLength(14);
    expect(cancelReason(1)).toBe("byOwner");
    expect(cancelReason(3)).toBe("priceOutsideAcceptable");
    expect(cancelReason(13)).toBe("liquidatable");
    expect(cancelReason(14)).toBe("unknown");
  });
});

describe("market policy", () => {
  const onchain = {
    name: "BTC-USD",
    inverse: true,
    primaryFeed: "0x00000000000000000000000000000000000000aa",
    secondaryFeed: "0x00000000000000000000000000000000000000bb",
  };
  const ok: MarketConfig = {
    id: "BTC-USD",
    kind: "inverse",
    primaryFeed: { value: "0x00000000000000000000000000000000000000AA", sourceUrl: "test", asOf: "2026-12-14", verified: true },
    secondaryFeed: { value: "0x00000000000000000000000000000000000000bb", sourceUrl: "test", asOf: "2026-12-14", verified: true },
    marketHours: false,
    enabled: true,
  };

  it("this build ships no market overrides", () => {
    expect(RAW_MARKET_OVERRIDES).toEqual({});
  });
  it("uses the shared market config; its markets are disabled until verified, so trading is not offered", () => {
    for (const id of [4663, 46630]) {
      const list = configuredMarkets(id);
      expect(list).toBe(MARKETS[id]);
      for (const m of list.filter((x) => !x.enabled)) expect(marketBlock({ ...onchain, name: m.id }, m)).toBe("configDisabled");
      // a market whose feeds are null in config is never tradable
      for (const m of list.filter((x) => !x.primaryFeed)) expect(marketBlock({ ...onchain, name: m.id }, m)).not.toBeNull();
    }
    expect(configuredMarkets(1)).toEqual([]);
  });
  it("blocks every mismatch and passes only an exact verified match", () => {
    expect(marketBlock(onchain, undefined)).toBe("notInConfig");
    expect(marketBlock(onchain, { ...ok, enabled: false })).toBe("configDisabled");
    expect(marketBlock(onchain, { ...ok, kind: "linear" })).toBe("kindMismatch");
    expect(marketBlock(onchain, { ...ok, primaryFeed: null } as unknown as MarketConfig)).toBe("feedUnverified");
    expect(marketBlock(onchain, { ...ok, primaryFeed: { ...ok.primaryFeed!, verified: false } } as MarketConfig)).toBe("feedUnverified");
    expect(marketBlock({ ...onchain, primaryFeed: "0x00000000000000000000000000000000000000cc" }, ok)).toBe("feedMismatch");
    expect(marketBlock(onchain, { ...ok, secondaryFeed: null } as unknown as MarketConfig)).toBe("feedMismatch");
    expect(marketBlock(onchain, ok)).toBeNull();
  });
});

// BTC-USD as the local e2e stack deploys it (e2e-perps/stack.ts).
const market: MarketSnapshot = {
  id: 0,
  name: "BTC-USD",
  inverse: true,
  params: {
    feeBps: 6n,
    maxLeverageX: 20n,
    mmrBps: 100n,
    maxDeviationBps: 100n,
    maxMoveBps: 1000n,
    maxCloseStalenessSec: 3600n,
    heartbeatSec: 3600n,
    btcHeartbeatSec: 3600n,
    graceSec: 600n,
    gapBandBps: 500n,
    skewScale: 10n ** 26n,
    oiCapLong: 10n ** 25n,
    oiCapShort: 10n ** 25n,
    minSize: E18,
    perBlockNotionalCapSats: 10n ** 9n,
  },
  primaryFeed: "0x00000000000000000000000000000000000000aa",
  secondaryFeed: "0x00000000000000000000000000000000000000bb",
  calendarId: 0n,
  price: { price: 100_000n * E18, updatedAt: 0n, roundId: 1n, status: 0, reasons: 0n, singleSource: false, liquidationsAllowed: true },
  longOI: 0n,
  shortOI: 0n,
  skew: 0n,
  fundingRate: 0n,
};
const globals: TradeGlobals = {
  sats: "0x00000000000000000000000000000000000000cc",
  satsSymbol: "cbBTC",
  minExecutionFee: 1000n,
  skewFeeCapBps: 50n,
  maxProfitMultiple: 9n,
  liqFeeBps: 50n,
  maxExecutionDelaySec: 300n,
  maxUtilisationBps: 8000n,
  poolAssets: 4_000_000n,
  poolReserved: 0n,
};

describe("order ticket", () => {
  it("converts notional to size both ways", () => {
    expect(sizeForNotional(true, 1000n, 100_000n * E18)).toBe(1000n * 100_000n * E18 / 10n ** 8n);
    expect(notional(true, sizeForNotional(true, 100_000n, 100_000n * E18), 100_000n * E18)).toBe(100_000n);
    expect(sizeForNotional(false, 500n, 250n * E18)).toBe((500n * 10n ** 36n) / (250n * E18));
    expect(sizeForNotional(true, 0n, 1n)).toBe(0n);
  });
  it("sizes at leverage with the exact perps-math fee, inside the leverage bound", () => {
    const size = sizeForLeverage(market, globals, true, 200_000n, 5n);
    expect(size).toBeGreaterThan(0n);
    const n = notional(true, size, market.price.price);
    const fee = skewFee(n, 6n, 50n, 0n, size, market.params.skewScale).fee;
    expect(withinLeverage(n, 200_000n - fee, 5n)).toBe(true);
    // and close to the bound (within 1 %)
    expect(n * 100n).toBeGreaterThan(5n * (200_000n - fee) * 99n);
  });
  it("previews with perps-math reserve and liquidation price and reports failing checks", () => {
    const size = sizeForLeverage(market, globals, true, 200_000n, 5n);
    const p = previewOpen(market, globals, { isLong: true, collateral: 200_000n, size })!;
    expect(p.checks).toEqual([]);
    expect(p.maxPayout).toBe(maxPayoutReserve(p.collateralAfter, 9n));
    expect(p.liquidationPrice).toBe(liquidationPrice(true, true, size, market.price.price, p.collateralAfter, 6n, 100n));
    expect(formatLiqPrice(true, true, p.liquidationPrice, "never")).toMatch(/^\$/);

    expect(previewOpen(market, { ...globals, poolAssets: 0n }, { isLong: true, collateral: 200_000n, size })!.checks).toContain("utilisation");
    expect(previewOpen(market, globals, { isLong: true, collateral: 200_000n, size: E18 / 2n })!.checks).toContain("belowMinSize");
    const big = sizeForNotional(true, 200_000n * 30n, market.price.price);
    expect(previewOpen(market, globals, { isLong: true, collateral: 200_000n, size: big })!.checks).toContain("leverage");
    const single = { ...market, price: { ...market.price, singleSource: true }, longOI: market.params.oiCapLong / 2n };
    expect(previewOpen(single, globals, { isLong: true, collateral: 200_000n, size })!.checks).toContain("oiCap");
    expect(previewOpen(market, globals, { isLong: true, collateral: 200_000n, size }, 10n ** 9n)!.checks).toContain("blockNotionalCap");
    expect(previewOpen({ ...market, price: { ...market.price, price: 0n } }, globals, { isLong: true, collateral: 1n, size })).toBeNull();
  });
  it("acceptable price moves against the trader", () => {
    const px = 100_000n * E18;
    expect(acceptablePrice(px, true, true, 50n)).toBe(100_500n * E18);
    expect(acceptablePrice(px, false, true, 50n)).toBe(99_500n * E18);
    expect(acceptablePrice(px, true, false, 50n)).toBe(99_500n * E18);
    expect(acceptablePrice(px, false, false, 50n)).toBe(100_500n * E18);
  });
  it("liquidation distance in bps and the never-liquidatable sentinels", () => {
    expect(liquidationDistanceBps(true, 100n, 90n)).toBe(1000);
    expect(liquidationDistanceBps(false, 100n, 120n)).toBe(2000);
    expect(liquidationDistanceBps(true, 100n, 120n)).toBe(0);
    expect(liquidationDistanceBps(true, 100n, 0n)).toBeNull();
    expect(liquidationDistanceBps(false, 100n, MAX_UINT256)).toBeNull();
  });
});

describe("perps formatting", () => {
  it("prices, sentinels, funding, ratios", () => {
    expect(formatPrice(true, 100_000n * E18)).toBe("$100,000.00");
    expect(formatPrice(false, 250_000n * E18)).toBe("250,000 sats");
    expect(formatLiqPrice(true, true, 0n, "never")).toBe("never");
    expect(formatLiqPrice(true, false, MAX_UINT256, "never")).toBe("never");
    expect(satsPerUsd(100_000n * E18)).toBe("1,000 sats");
    expect(fundingPerHour(0n)).toBe("0.0000%");
    // 1e12 per second (1e18 = 100 %/s) × 3,600 s = 0.36 % per hour
    expect(fundingPerHour(10n ** 12n)).toBe("+0.3600%");
    expect(fundingPerHour(-(10n ** 12n))).toBe("−0.3600%");
    expect(signedSats(5n)).toBe("+5 sats");
    expect(signedSats(-5n)).toBe("−5 sats");
    expect(x100(1234n)).toBe("12.34");
    expect(ratioPct(1n, 4n)).toBe("25.00%");
    expect(ratioPct(1n, 0n)).toBe("–");
  });
});

describe("margin one-time keys", () => {
  it("reads the used bitmap per leaf (bit i of word w = leaf 256w + i)", () => {
    const bm = [1n | (1n << 255n), 0n, 1n << 3n, 0n];
    expect(leafUsed(bm, 0)).toBe(true);
    expect(leafUsed(bm, 1)).toBe(false);
    expect(leafUsed(bm, 255)).toBe(true);
    expect(leafUsed(bm, 515)).toBe(true);
    expect(leafUsed(bm, 1023)).toBe(false);
    expect(MAX_EPOCH).toBeGreaterThan(0);
  });
  it("local withdraw digest matches the shared KAT vectors", () => {
    const kat = JSON.parse(readFileSync(fileURLToPath(new URL("../../../kat/digests.json", import.meta.url)), "utf8")) as {
      marginWithdraw: Record<string, string | number>[];
    };
    expect(kat.marginWithdraw.length).toBeGreaterThan(0);
    for (const r of kat.marginWithdraw) {
      const digest = localWithdrawDigest({
        views: "0x0000000000000000000000000000000000000001",
        perps: r.perps as `0x${string}`,
        chainId: Number(r.chainId),
        account: r.account as `0x${string}`,
        root: r.root as `0x${string}`,
        sats: r.token as `0x${string}`,
        to: r.to as `0x${string}`,
        amount: BigInt(r.amount!),
        leaf: Number(r.leaf),
      });
      expect(digest).toBe(r.digest);
    }
  });
});

describe("listing spec from the recorded governor call", () => {
  it("decodes BTC-USD's addMarket parameters from deployments/4663.stage3.json, without feeds", async () => {
    const { getDeployment } = await import("@/lib/deployments");
    const { listingSpec } = await import("@/lib/perps/listing");
    const d = getDeployment(4663)!;
    const s = listingSpec(d.perps?.governorCalls ?? [], "BTC-USD")!;
    expect(s.name).toBe("BTC-USD");
    expect(s.maxLeverageX).toBe(20n);
    expect(s.feeBps).toBe(6n);
    expect(s.mmrBps).toBe(100n);
    expect(s.oiCapLong).toBe(25_000n * E18);
    expect(s.minSize).toBe(10n * E18);
    expect(s.perBlockNotionalCapSats).toBe(25_000_000n);
    expect(s.heartbeatSec).toBe(21_600n);
    expect(Object.keys(s).some((k) => /feed/i.test(k))).toBe(false);
    expect(listingSpec(d.perps?.governorCalls ?? [], "ETH-USD")).toBeNull();
  });
});
