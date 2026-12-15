// Exit state machine helpers (Appendix Q7.3). Times are chain seconds; the UI advances the clock from the
// timestamp of the block it read, so a wrong local clock does not move an exit between states.

export const EXIT_STATE = { NONE: 0, LOCKED: 1, OPEN: 2, EXPIRED: 3 } as const;
export type ExitStateCode = (typeof EXIT_STATE)[keyof typeof EXIT_STATE];

export interface ExitInfo {
  to: `0x${string}`;
  nonce: bigint;
  unlockAt: bigint;
  expiresAt: bigint;
}

/** Same rule as the vault's exitState view, evaluated at `now` (seconds). */
export function exitStateAt(e: Pick<ExitInfo, "unlockAt" | "expiresAt">, now: bigint): ExitStateCode {
  if (e.unlockAt === 0n) return EXIT_STATE.NONE;
  if (now < e.unlockAt) return EXIT_STATE.LOCKED;
  if (now < e.expiresAt) return EXIT_STATE.OPEN;
  return EXIT_STATE.EXPIRED;
}

/** Chain time now: the read block's timestamp plus the wall time elapsed since the read. */
export function chainNow(blockTimestamp: bigint, readAtMs: number, nowMs: number): bigint {
  const elapsed = Math.max(0, Math.floor((nowMs - readAtMs) / 1000));
  return blockTimestamp + BigInt(elapsed);
}

export interface Countdown {
  total: bigint;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Time left until `target` (seconds, never negative). */
export function countdown(target: bigint, now: bigint): Countdown {
  const total = target > now ? target - now : 0n;
  const t = Number(total);
  return {
    total,
    days: Math.floor(t / 86_400),
    hours: Math.floor((t % 86_400) / 3_600),
    minutes: Math.floor((t % 3_600) / 60),
    seconds: t % 60,
  };
}

/** "13d 04h 05m 06s"; leading zero units are dropped, seconds always shown. */
export function formatCountdown(c: Countdown): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const parts: string[] = [];
  if (c.days > 0) parts.push(`${c.days}d`);
  if (c.days > 0 || c.hours > 0) parts.push(`${two(c.hours)}h`);
  if (c.days > 0 || c.hours > 0 || c.minutes > 0) parts.push(`${two(c.minutes)}m`);
  parts.push(`${two(c.seconds)}s`);
  return parts.join(" ");
}

/** UTC date-time for a chain timestamp, fixed format so server and client agree. */
export function formatChainTime(ts: bigint): string {
  return new Date(Number(ts) * 1000).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}
