"use client";

import { launchCopy, type PonsDeployment } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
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

export function RiskNote() {
  return (
    <div data-testid="launch-risk">
      <Callout tone="warn" title={c.risk.title}>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {c.risk.items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Callout>
    </div>
  );
}

export function HowItWorks() {
  return (
    <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="launch-how">
      <h2 id="launch-how" className="font-display text-2xl text-bone">
        {c.how.title}
      </h2>
      <ol className="grid gap-4 md:grid-cols-3">
        {c.how.steps.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-2">
            <span className="grid size-10 place-items-center rounded-[12px] border border-gild/30 bg-gild/10 font-mono text-sm text-gild">{String(i + 1).padStart(2, "0")}</span>
            <p className="font-medium text-bone">{s.title}</p>
            <p className="text-sm leading-relaxed text-ash">{s.body}</p>
          </li>
        ))}
      </ol>
      <p className="text-sm text-ash">{c.how.onlyOurs}</p>
    </section>
  );
}

export function Unavailable({ a }: { a: Extract<LaunchpadAvailability, { ok: false }> }) {
  const chain = activeChainConfig.name;
  const body = a.reason === "no-pons" ? c.unavailable.noPons(chain) : a.reason === "unverified" ? c.unavailable.unverified(chain) : c.unavailable.noRegistry(chain);
  return (
    <section aria-labelledby="launch-unavailable" className="card flex flex-col gap-4 p-5 md:p-6" data-testid="launch-unavailable" data-reason={a.reason}>
      <p className="eyebrow">{chain}</p>
      <h2 id="launch-unavailable" className="font-display text-2xl text-bone md:text-3xl">
        {c.unavailable.title}
      </h2>
      <p className="max-w-2xl text-ash">{body}</p>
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
      <p className="text-xs uppercase tracking-[0.14em] text-ash">{c.unavailable.addresses}</p>
      <ul className="mt-2 flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.label} className="flex flex-col gap-1">
            <span className="text-sm text-bone">{r.label}</span>
            <span className="break-all font-mono text-xs text-ash">{r.s.value}</span>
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
      className="h-2 w-full overflow-hidden rounded-full bg-stone"
    >
      <div className="h-full rounded-full bg-gild transition-[width] duration-500" style={{ width: `${width}%` }} />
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
          ? "grid size-14 shrink-0 place-items-center rounded-2xl border border-transparent bg-stone/70 font-display text-xl text-gild"
          : "grid size-10 shrink-0 place-items-center rounded-xl border border-transparent bg-stone/70 font-display text-base text-gild"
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
