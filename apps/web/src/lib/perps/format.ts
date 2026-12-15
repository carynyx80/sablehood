import { MAX_UINT256 } from "@sablehood/perps-math";
import { formatSats, formatUnits, formatUsd } from "@/lib/format";

const WAD = 10n ** 18n;

/** Oracle price in its native unit: USD per BTC (inverse) or sats per token (linear). */
export function formatPrice(inverse: boolean, price: bigint): string {
  if (inverse) return formatUsd(price, 18);
  return `${formatUnits(price, 18, { maxFraction: 2 })} sats`;
}

/** Linear price × BTC/USD (inverse market price) → USD, or null without a BTC/USD price. */
export function linearPriceUsd(price: bigint, btcUsd: bigint | null): string | null {
  if (!btcUsd || btcUsd <= 0n) return null;
  return formatUsd((price * btcUsd) / 10n ** 8n / WAD, 18);
}

/** BTC-USD price → sats per one US dollar. */
export function satsPerUsd(btcUsd: bigint): string {
  if (btcUsd <= 0n) return "–";
  return `${formatUnits((10n ** 8n * WAD * WAD) / btcUsd, 18, { maxFraction: 2 })} sats`;
}

/** Sats → USD using a BTC-USD price (USD × 1e18 per BTC). */
export function satsToUsd(sats: bigint, btcUsd: bigint | null): string | null {
  if (!btcUsd || btcUsd <= 0n) return null;
  return formatUsd((sats * btcUsd) / 10n ** 8n, 18);
}

export function formatSize(inverse: boolean, size: bigint): string {
  return inverse ? formatUsd(size, 18) : `${formatUnits(size, 18, { maxFraction: 4 })}`;
}

export function formatLiqPrice(inverse: boolean, isLong: boolean, liq: bigint, never: string): string {
  if (isLong ? liq === 0n : liq === MAX_UINT256) return never;
  return formatPrice(inverse, liq);
}

/** Funding rate per second (1e18 = 100 % of notional) → signed percent per hour. */
export function fundingPerHour(rate: bigint): string {
  const pct = rate * 3600n * 100n;
  const s = formatUnits(pct < 0n ? -pct : pct, 18, { maxFraction: 4, minFraction: 4 });
  return `${rate < 0n ? "−" : rate > 0n ? "+" : ""}${s}%`;
}

export function signedSats(v: bigint): string {
  return v > 0n ? `+${formatSats(v)}` : formatSats(v);
}

/** Integer × 100 → "12.34". */
export function x100(v: bigint): string {
  return formatUnits(v, 2, { maxFraction: 2, minFraction: 2 });
}

/** Ratio in bps → "12.34%". */
export function ratioPct(num: bigint, den: bigint): string {
  if (den <= 0n) return "–";
  return `${formatUnits((num * 10_000n) / den, 2, { maxFraction: 2, minFraction: 2 })}%`;
}
