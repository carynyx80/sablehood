// Number formatting. All functions are pure and locale-pinned (en-US grouping) so that numbers render
// identically on server and client. Amounts are bigint wherever they come from chain.

export const SATS_PER_BTC = 100_000_000n;

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 1234567n → "1,234,567". Accepts negative values. */
export function formatInteger(n: bigint | number): string {
  const v = typeof n === "number" ? BigInt(Math.trunc(n)) : n;
  const neg = v < 0n;
  const s = group((neg ? -v : v).toString());
  return neg ? `−${s}` : s;
}

/** Sats as an integer count with a unit: "1 sat", "100,000,000 sats". */
export function formatSats(sats: bigint | number, opts: { unit?: boolean } = {}): string {
  const v = typeof sats === "number" ? BigInt(Math.trunc(sats)) : sats;
  const body = formatInteger(v);
  if (opts.unit === false) return body;
  const abs = v < 0n ? -v : v;
  return `${body} ${abs === 1n ? "sat" : "sats"}`;
}

/**
 * Fixed-point bigint → decimal string, truncating (never rounding up) to `maxFraction` digits and
 * trimming trailing zeros down to `minFraction`.
 */
export function formatUnits(
  value: bigint,
  decimals: number,
  opts: { maxFraction?: number; minFraction?: number; grouping?: boolean } = {},
): string {
  const { maxFraction = decimals, minFraction = 0, grouping = true } = opts;
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = decimals > 0 ? (abs % base).toString().padStart(decimals, "0") : "";
  frac = frac.slice(0, Math.max(0, maxFraction));
  while (frac.length > minFraction && frac.endsWith("0")) frac = frac.slice(0, -1);
  const w = grouping ? group(whole.toString()) : whole.toString();
  const s = frac.length ? `${w}.${frac}` : w;
  return neg ? `−${s}` : s;
}

/** Sats → "0.00010000 BTC" style (8 decimals by default, trailing zeros kept for a stable column). */
export function formatBtc(sats: bigint | number, opts: { trim?: boolean; unit?: boolean } = {}): string {
  const v = typeof sats === "number" ? BigInt(Math.trunc(sats)) : sats;
  const s = formatUnits(v, 8, { minFraction: opts.trim ? 0 : 8 });
  return opts.unit === false ? s : `${s} BTC`;
}

/** Parse a user-entered decimal into fixed point. Returns null when the input is not a valid amount. */
export function parseUnits(input: string, decimals: number): bigint | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") return null;
  const [w = "0", f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/**
 * USD from a fixed-point value. `value` is USD × 10^decimals (e.g. a Chainlink answer with 8 decimals).
 * Cents are truncated. Values under one cent show as "< $0.01".
 */
export function formatUsd(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  if (abs > 0n && abs * 100n < 10n ** BigInt(decimals)) return neg ? "> −$0.01" : "< $0.01";
  const s = formatUnits(abs, decimals, { maxFraction: 2, minFraction: 2 });
  return `${neg ? "−" : ""}$${s}`;
}

/** `usd × 1e8 / btcUsd` with both in the same fixed point: the sats line under every amount (5.2). */
export function usdToSats(usd: bigint, btcUsd: bigint): bigint {
  if (btcUsd <= 0n) throw new RangeError("btcUsd must be positive");
  return (usd * SATS_PER_BTC) / btcUsd;
}

/** Basis points → "0.50%". */
export function formatBps(bps: number | bigint): string {
  const v = Number(bps);
  return `${(v / 100).toFixed(2)}%`;
}

/** 0x1234…abcd */
export function shortAddress(addr: string, lead = 6, tail = 4): string {
  if (addr.length <= lead + tail + 1) return addr;
  return `${addr.slice(0, lead)}…${addr.slice(-tail)}`;
}

/** Seconds → "14 days", "2 hours", "10 minutes", "45 s". Whole units only; used for durations from config. */
export function formatDuration(sec: number): string {
  const units: [number, string][] = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (sec >= size && sec % size === 0) {
      const n = sec / size;
      return `${n} ${name}${n === 1 ? "" : "s"}`;
    }
  }
  return `${sec} s`;
}

/** Age of a unix timestamp relative to `now` (seconds), coarse and honest: "12 s ago", "3 min ago". */
export function formatAge(thenSec: number, nowSec: number): string {
  const d = Math.max(0, Math.round(nowSec - thenSec));
  if (d < 60) return `${d} s ago`;
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86_400)} d ago`;
}
