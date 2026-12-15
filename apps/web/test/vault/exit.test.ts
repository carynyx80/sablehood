import { describe, expect, it } from "vitest";
import { EXIT_STATE, chainNow, countdown, exitStateAt, formatChainTime, formatCountdown } from "@/lib/vault/exit";

const DAY = 86_400n;

describe("exitStateAt mirrors the vault's exitState (Q7.3)", () => {
  const t = 1_000_000n;
  const e = { unlockAt: t + 14n * DAY, expiresAt: t + 21n * DAY };
  it("NONE without a pending exit", () => expect(exitStateAt({ unlockAt: 0n, expiresAt: 0n }, t)).toBe(EXIT_STATE.NONE));
  it("LOCKED until unlockAt − 1", () => {
    expect(exitStateAt(e, t)).toBe(EXIT_STATE.LOCKED);
    expect(exitStateAt(e, e.unlockAt - 1n)).toBe(EXIT_STATE.LOCKED);
  });
  it("OPEN from unlockAt to expiresAt − 1", () => {
    expect(exitStateAt(e, e.unlockAt)).toBe(EXIT_STATE.OPEN);
    expect(exitStateAt(e, e.expiresAt - 1n)).toBe(EXIT_STATE.OPEN);
  });
  it("EXPIRED from expiresAt", () => expect(exitStateAt(e, e.expiresAt)).toBe(EXIT_STATE.EXPIRED));
});

describe("clock", () => {
  it("advances chain time by whole elapsed seconds, never backwards", () => {
    expect(chainNow(100n, 1_000, 1_000)).toBe(100n);
    expect(chainNow(100n, 1_000, 3_999)).toBe(102n);
    expect(chainNow(100n, 5_000, 1_000)).toBe(100n);
  });
  it("counts down to zero", () => {
    const c = countdown(100n + 14n * DAY, 100n);
    expect(c).toMatchObject({ days: 14, hours: 0, minutes: 0, seconds: 0 });
    expect(countdown(100n, 200n).total).toBe(0n);
    expect(countdown(3_725n + 86_400n, 0n)).toMatchObject({ days: 1, hours: 1, minutes: 2, seconds: 5 });
  });
  it("formats compactly", () => {
    expect(formatCountdown(countdown(3_725n + 86_400n, 0n))).toBe("1d 01h 02m 05s");
    expect(formatCountdown(countdown(125n, 0n))).toBe("02m 05s");
    expect(formatCountdown(countdown(5n, 0n))).toBe("05s");
    expect(formatCountdown(countdown(0n, 0n))).toBe("00s");
  });
  it("prints chain timestamps in UTC", () => {
    expect(formatChainTime(0n)).toBe("1970-01-01 00:00:00 UTC");
    expect(formatChainTime(1_767_225_600n)).toBe("2026-01-01 00:00:00 UTC");
  });
});
