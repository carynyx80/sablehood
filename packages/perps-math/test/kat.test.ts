import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as pm from "../src/index";

interface KatCase {
  id: number;
  fn: string;
  note: string;
  args: string[];
  out: string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const kat = JSON.parse(readFileSync(resolve(here, "../../../kat/perps.json"), "utf8")) as {
  count: number;
  cases: KatCase[];
};

const b = (s: string): boolean => {
  if (s !== "0" && s !== "1") throw new Error(`bad bool ${s}`);
  return s === "1";
};
const n = (s: string): bigint => BigInt(s);
const enc = (v: bigint | boolean): string => (typeof v === "boolean" ? (v ? "1" : "0") : v.toString());

type Fn = (a: string[]) => (bigint | boolean)[];

const dispatch: Record<string, Fn> = {
  linearPnl: (a) => [pm.linearPnl(b(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!))],
  inversePnl: (a) => [pm.inversePnl(b(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!))],
  linearNotional: (a) => [pm.linearNotional(n(a[0]!), n(a[1]!))],
  inverseNotional: (a) => [pm.inverseNotional(n(a[0]!), n(a[1]!))],
  tradeFee: (a) => [pm.tradeFee(n(a[0]!), n(a[1]!))],
  skewFee: (a) => {
    const r = pm.skewFee(n(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!), n(a[5]!));
    return [r.fee, r.baseFee, r.skewCharge, r.skewDiscount];
  },
  feeSplit: (a) => {
    const r = pm.feeSplit(n(a[0]!));
    return [r.lp, r.insurance, r.protocol];
  },
  fundingRate: (a) => [pm.fundingRate(n(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!))],
  fundingIndexDelta: (a) => [pm.fundingIndexDelta(b(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!))],
  fundingOwed: (a) => [pm.fundingOwed(b(a[0]!), n(a[1]!), n(a[2]!))],
  fundingAccrual: (a) => {
    const r = pm.fundingAccrual(
      b(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!), n(a[5]!), n(a[6]!), b(a[7]!), n(a[8]!),
    );
    return [r.rate, r.indexDelta, r.owed];
  },
  borrowRate: (a) => [pm.borrowRate(n(a[0]!), n(a[1]!), n(a[2]!))],
  borrowIndexDelta: (a) => [pm.borrowIndexDelta(b(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!))],
  borrowOwed: (a) => [pm.borrowOwed(n(a[0]!), n(a[1]!))],
  equity: (a) => [pm.equity(n(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!))],
  maintenanceMargin: (a) => [pm.maintenanceMargin(n(a[0]!), n(a[1]!))],
  isLiquidatable: (a) => [pm.isLiquidatable(n(a[0]!), n(a[1]!), n(a[2]!))],
  liquidationSplit: (a) => {
    const r = pm.liquidationSplit(n(a[0]!), n(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!), n(a[5]!), n(a[6]!));
    return [r.available, r.feePaid, r.liquidatorReward, r.toPool, r.badDebt];
  },
  positionHealth: (a) => {
    const r = pm.positionHealth(
      b(a[0]!), b(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!), n(a[5]!), n(a[6]!), n(a[7]!), n(a[8]!), n(a[9]!),
    );
    return [r.pnl, r.notional, r.closeFee, r.equity, r.maintenance, r.liquidatable];
  },
  liquidationPrice: (a) => [
    pm.liquidationPrice(b(a[0]!), b(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!), n(a[5]!), n(a[6]!)),
  ],
  maxPayoutReserve: (a) => [pm.maxPayoutReserve(n(a[0]!), n(a[1]!))],
  cappedPnl: (a) => [pm.cappedPnl(n(a[0]!), n(a[1]!))],
  withinLeverage: (a) => [pm.withinLeverage(n(a[0]!), n(a[1]!), n(a[2]!))],
  withinUtilisation: (a) => [pm.withinUtilisation(n(a[0]!), n(a[1]!), n(a[2]!))],
  linearEntryAcc: (a) => [pm.linearEntryAcc(n(a[0]!), n(a[1]!))],
  inverseEntryAcc: (a) => [pm.inverseEntryAcc(b(a[0]!), n(a[1]!), n(a[2]!))],
  sidePnl: (a) => [pm.sidePnl(b(a[0]!), b(a[1]!), n(a[2]!), n(a[3]!), n(a[4]!))],
  cappedSidePnl: (a) => [pm.cappedSidePnl(n(a[0]!), n(a[1]!), n(a[2]!))],
};

describe("kat/perps.json", () => {
  it("has at least 300 cases and every fn is implemented", () => {
    expect(kat.cases.length).toBe(kat.count);
    expect(kat.count).toBeGreaterThanOrEqual(300);
    for (const c of kat.cases) expect(dispatch[c.fn], c.fn).toBeDefined();
  });

  for (const c of kat.cases) {
    it(`#${c.id} ${c.fn} ${c.note}`, () => {
      const got = dispatch[c.fn]!(c.args).map(enc);
      expect(got).toEqual(c.out);
    });
  }
});

describe("rounding primitives", () => {
  it("floor/ceil/trunc on signed values", () => {
    expect(pm.floorDiv(-7n, 2n)).toBe(-4n);
    expect(pm.ceilDiv(-7n, 2n)).toBe(-3n);
    expect(pm.truncDiv(-7n, 2n)).toBe(-3n);
    expect(pm.floorDiv(7n, 2n)).toBe(3n);
    expect(pm.ceilDiv(7n, 2n)).toBe(4n);
    expect(pm.floorDiv(7n, -2n)).toBe(-4n);
    expect(pm.floorDiv(-8n, 2n)).toBe(-4n);
    expect(() => pm.floorDiv(1n, 0n)).toThrow();
  });

  it("poolNav floors at zero and subtracts capped side pnl", () => {
    expect(pm.poolNav(1000n, [100n, -50n])).toBe(950n);
    expect(pm.poolNav(10n, [100n])).toBe(0n);
  });

  it("rejects bad domains", () => {
    expect(() => pm.inverseNotional(1n, 0n)).toThrow();
    expect(() => pm.liquidationPrice(false, true, 1n, 1n, 0n, 5000n, 5000n)).toThrow();
    expect(() => pm.skewFee(1n, 1n, 1n, 0n, 0n, 0n)).toThrow();
  });
});
