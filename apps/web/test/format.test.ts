import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatBps,
  formatBtc,
  formatDuration,
  formatInteger,
  formatSats,
  formatUnits,
  formatUsd,
  parseUnits,
  shortAddress,
  usdToSats,
} from "@/lib/format";

describe("formatInteger / formatSats", () => {
  it("groups thousands with en-US commas", () => {
    expect(formatInteger(0n)).toBe("0");
    expect(formatInteger(999)).toBe("999");
    expect(formatInteger(1234567n)).toBe("1,234,567");
    expect(formatInteger(-1000n)).toBe("−1,000");
  });
  it("pluralises sats", () => {
    expect(formatSats(1n)).toBe("1 sat");
    expect(formatSats(0n)).toBe("0 sats");
    expect(formatSats(100_000_000n)).toBe("100,000,000 sats");
    expect(formatSats(-1n)).toBe("−1 sat");
    expect(formatSats(2100n, { unit: false })).toBe("2,100");
  });
});

describe("formatUnits / formatBtc", () => {
  it("truncates, never rounds up", () => {
    expect(formatUnits(1_999_999n, 6, { maxFraction: 2 })).toBe("1.99");
    expect(formatUnits(123n, 2)).toBe("1.23");
    expect(formatUnits(100n, 2)).toBe("1");
    expect(formatUnits(100n, 2, { minFraction: 2 })).toBe("1.00");
    expect(formatUnits(1_000_000_000n, 0)).toBe("1,000,000,000");
    expect(formatUnits(1_000_000_000n, 0, { grouping: false })).toBe("1000000000");
    expect(formatUnits(-5n, 1)).toBe("−0.5");
  });
  it("formats BTC from sats with a stable eight-digit column", () => {
    expect(formatBtc(1n)).toBe("0.00000001 BTC");
    expect(formatBtc(100_000_000n)).toBe("1.00000000 BTC");
    expect(formatBtc(150_000_000n, { trim: true })).toBe("1.5 BTC");
    expect(formatBtc(2_100_000_000_000_000n, { unit: false })).toBe("21,000,000.00000000");
  });
});

describe("parseUnits", () => {
  it("parses user input into fixed point", () => {
    expect(parseUnits("1", 8)).toBe(100_000_000n);
    expect(parseUnits("0.00000001", 8)).toBe(1n);
    expect(parseUnits(".5", 2)).toBe(50n);
    expect(parseUnits("1,000.25", 2)).toBe(100_025n);
  });
  it("rejects invalid or over-precise input", () => {
    for (const bad of ["", ".", "abc", "1.2.3", "-1", "1e5"]) expect(parseUnits(bad, 8)).toBeNull();
    expect(parseUnits("0.000000001", 8)).toBeNull();
  });
  it("round-trips with formatUnits", () => {
    for (const v of [0n, 1n, 12_345_678n, 99_999_999_999n]) {
      expect(parseUnits(formatUnits(v, 8, { grouping: false }), 8)).toBe(v);
    }
  });
});

describe("USD", () => {
  it("truncates cents and marks sub-cent values", () => {
    expect(formatUsd(123_456_789n, 8)).toBe("$1.23");
    expect(formatUsd(1_234_567_800_000n, 8)).toBe("$12,345.67");
    expect(formatUsd(0n, 8)).toBe("$0.00");
    expect(formatUsd(1n, 8)).toBe("< $0.01");
    expect(formatUsd(-250_000_000n, 8)).toBe("−$2.50");
  });
  it("converts USD to sats with integer maths", () => {
    // $1 at a BTC price of $100,000 (both 8 decimals) is 1,000 sats.
    expect(usdToSats(100_000_000n, 10_000_000_000_000n)).toBe(1_000n);
    expect(() => usdToSats(1n, 0n)).toThrow(RangeError);
  });
});

describe("small formatters", () => {
  it("bps", () => {
    expect(formatBps(50)).toBe("0.50%");
    expect(formatBps(10_000n)).toBe("100.00%");
  });
  it("addresses", () => {
    expect(shortAddress("0x1234567890abcdef1234567890abcdef12345678")).toBe("0x1234…5678");
    expect(shortAddress("0x12")).toBe("0x12");
  });
  it("durations use whole units", () => {
    expect(formatDuration(14 * 86_400)).toBe("14 days");
    expect(formatDuration(86_400)).toBe("1 day");
    expect(formatDuration(600)).toBe("10 minutes");
    expect(formatDuration(3_600)).toBe("1 hour");
    expect(formatDuration(45)).toBe("45 s");
  });
  it("ages are coarse", () => {
    expect(formatAge(100, 112)).toBe("12 s ago");
    expect(formatAge(0, 180)).toBe("3 min ago");
    expect(formatAge(0, 7_200)).toBe("2 h ago");
    expect(formatAge(0, 3 * 86_400)).toBe("3 d ago");
    expect(formatAge(200, 100)).toBe("0 s ago");
  });
});
