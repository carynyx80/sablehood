"use client";

import { launchCopy, type PonsDeployment } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { SourceTag } from "@/components/ui/SourceTag";
import { activeChainConfig } from "@/lib/chains";
import { formatUnits } from "@/lib/format";
import type { LaunchpadAvailability } from "@/lib/launch/availability";
import { PRICE_EXTRA_DECIMALS, toSignificant } from "@/lib/launch/math";

const c = launchCopy;

/** Units of an asset, as read from chain (never assumed). */
export interface Unit {
  symbol: string;
  decimals: number;
}

/** An amount of `unit` for display, truncated to `maxFraction` places. */
export function amount(v: bigint, unit: Unit, maxFraction = 6): string {
  return `${formatUnits(v, unit.decimals, { maxFraction })} ${unit.symbol}`;
}

/** A price from math.spotPriceX18, in `unit` per whole token, to four significant digits. */
export function price(vX18: bigint, unit: Unit): string {
  return `${toSignificant(vX18, unit.decimals + PRICE_EXTRA_DECIMALS, 4)} ${unit.symbol}`;
}

/** Whole tokens for display. */
export function tokens(v: bigint, decimals: number, symbol?: string, maxFraction = 2): string {
  const s = formatUnits(v, decimals, { maxFraction });
  return symbol ? `${s} ${symbol}` : s;
}

/** bps (0..10000) → "42.17%" */
export function pct(bps: bigint): string {
  return `${(Number(bps) / 100).toFixed(2)}%`;
}

export function HowItWorks() {
  return (
    <section className="flex max-w-3xl flex-col gap-4" aria-labelledby="launch-how" data-testid="launch-how">
      <h2 id="launch-how" className="type-h2 text-bone">
        {c.how.title}
      </h2>
      <ol className="divide-y divide-seam border-y border-seam">
        {c.how.steps.map((s, i) => (
          <li key={s.title} className="grid grid-cols-[2rem_1fr] gap-x-4 py-4">
            <span className="type-figure pt-px text-lichen">{i + 1}</span>
            <div className="min-w-0">
              <p className="font-semibold text-bone">{s.title}</p>
              <p className="type-small mt-1 text-lichen">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="type-small text-lichen">{c.how.onlyOurs}</p>
    </section>
  );
}

export function Unavailable({ a }: { a: Extract<LaunchpadAvailability, { ok: false }> }) {
  const chain = activeChainConfig.name;
  const body = a.reason === "no-pons" ? c.unavailable.noPons(chain) : a.reason === "unverified" ? c.unavailable.unverified(chain) : c.unavailable.noRegistry(chain);
  return (
    <section aria-labelledby="launch-unavailable" className="card flex flex-col gap-4 p-5 md:p-6" data-testid="launch-unavailable" data-reason={a.reason}>
      <h2 id="launch-unavailable" className="type-h2 text-bone">
        {c.unavailable.title}
      </h2>
      <p className="type-label -mt-2 text-lichen">{chain}</p>
      <p className="type-body max-w-[68ch] text-lichen">{body}</p>
      {a.pons && <PonsAddresses pons={a.pons} />}
    </section>
  );
}

function PonsAddresses({ pons }: { pons: PonsDeployment }) {
  const rows = [
    { label: "PonsV2LaunchFactory", s: pons.factory },
    { label: "PonsV2LaunchAndBuy", s: pons.launchAndBuy },
    { label: c.terms.pairAsset, s: pons.btcPair },
  ];
  return (
    <div>
      <p className="type-label text-lichen">{c.unavailable.addresses}</p>
      <ul className="mt-2 flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.label} className="flex flex-col gap-1">
            <span className="text-sm text-bone">{r.label}</span>
            <span className="type-machine break-all text-lichen">{r.s.value}</span>
            <SourceTag s={r.s} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProgressBar({ bps, label, testId }: { bps: bigint; label: string; testId?: string }) {
  const width = Math.min(100, Math.max(0, Number(bps) / 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Number(width.toFixed(2))}
      data-testid={testId}
      className="h-1.5 w-full overflow-hidden rounded-control bg-peat"
    >
      <div className="h-full origin-left bg-bone transition-transform duration-500 ease-out" style={{ transform: `scaleX(${width / 100})` }} />
    </div>
  );
}

/** Letter mark for a token. The token image link is not fetched: it would load from a host the user did not pick. */
export function Monogram({ symbol, size = "md" }: { symbol: string; size?: "md" | "lg" }) {
  const letters = [...symbol.trim()].slice(0, 2).join("").toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={
        size === "lg"
          ? "grid size-14 shrink-0 place-items-center rounded-card bg-peat font-sans text-xl font-bold text-bone"
          : "grid size-10 shrink-0 place-items-center rounded-field bg-peat font-sans text-base font-bold text-bone"
      }
    >
      {letters}
    </span>
  );
}

export function PhaseBadge({ phase }: { phase: number }) {
  const tone = phase === 0 ? "frost" : phase === 2 ? "rise" : "lamp";
  return (
    <Badge tone={tone} dot>
      {c.list.phase[phase] ?? c.list.phase[0]}
    </Badge>
  );
}
