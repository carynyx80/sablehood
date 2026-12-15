"use client";

import { perpsCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { cx } from "@/components/ui/cx";
import { formatAge, formatSats } from "@/lib/format";
import { formatPrice, formatSize, fundingPerHour, linearPriceUsd, ratioPct, satsPerUsd } from "@/lib/perps/format";
import type { MarketBlock } from "@/lib/perps/policy";
import type { MarketSnapshot } from "@/lib/perps/reads";
import { reasonKeys, statusOf, type MarketStatus } from "@/lib/perps/status";
import { Stat } from "./parts";

const c = perpsCopy.trade;
const tone: Record<MarketStatus, "rise" | "lamp" | "ember"> = { open: "rise", closeOnly: "lamp", frozen: "ember" };

/** Status pill: Open / Close-only: reason / Frozen: reason, straight from SableOracle.getPrice. */
export function StatusPill({ m, wrap = false }: { m: MarketSnapshot; wrap?: boolean }) {
  const s = statusOf(m.price.status);
  const reasons = reasonKeys(m.price.reasons).map((k) => c.reasons[k]);
  return (
    <Badge tone={tone[s]} dot title={c.statusHelp[s]} className={wrap ? "max-w-full whitespace-normal! rounded-2xl" : undefined}>
      <span data-testid={`status-${m.name}`} data-status={s}>
        {c.status[s]}
        {s !== "open" && reasons.length > 0 ? `: ${reasons.join(", ")}` : ""}
      </span>
    </Badge>
  );
}

export function MarketList({
  markets,
  blocks,
  selected,
  onSelect,
}: {
  markets: MarketSnapshot[];
  blocks: (MarketBlock | null)[];
  selected: number;
  onSelect: (id: number) => void;
}) {
  return (
    <nav aria-label={c.markets} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {markets.map((m) => (
        <button
          key={m.id}
          type="button"
          data-testid={`market-${m.name}`}
          aria-pressed={m.id === selected}
          onClick={() => onSelect(m.id)}
          className={cx(
            "flex min-h-11 shrink-0 items-center gap-2 rounded-2xl border px-3.5 py-2 text-left transition-colors",
            m.id === selected ? "border-gild/40 bg-gild/8 shadow-soft" : "border-seam bg-pelt hover:border-seam-strong",
          )}
        >
          <span className="text-sm font-semibold text-bone">{m.name}</span>
          <StatusPill m={m} />
          {blocks[m.id] && <Badge tone="neutral">{c.openingOff}</Badge>}
        </button>
      ))}
    </nav>
  );
}

export function MarketPanel({ m, block, now, btcUsd }: { m: MarketSnapshot; block: MarketBlock | null; now: bigint; btcUsd: bigint | null }) {
  const s = statusOf(m.price.status);
  const ticker = m.name.split("-")[0] ?? m.name;
  const capL = m.price.singleSource ? m.params.oiCapLong / 2n : m.params.oiCapLong;
  const capS = m.price.singleSource ? m.params.oiCapShort / 2n : m.params.oiCapShort;
  const usd = m.inverse ? null : linearPriceUsd(m.price.price, btcUsd);
  return (
    <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="market-title" data-testid="market-panel">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="market-title" className="font-display text-3xl text-bone">
            {m.name}
          </h2>
          <p className="text-xs text-ash">{m.inverse ? c.inverse : c.linear}</p>
        </div>
        <StatusPill m={m} wrap />
      </header>

      {block && (
        <div data-testid="market-blocked" data-block={block}>
          <Callout tone="warn">{c.blocked[block]}</Callout>
        </div>
      )}
      {s !== "open" && <p className="text-sm text-ash">{c.statusHelp[s]}</p>}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {m.price.price === 0n ? (
          <Stat label={c.price} value={c.noPrice} testId="market-price" />
        ) : m.inverse ? (
          <Stat label={c.priceUsd} value={formatPrice(true, m.price.price)} sub={c.oneUsd(satsPerUsd(m.price.price))} testId="market-price" />
        ) : (
          <Stat label={c.priceSats} value={formatPrice(false, m.price.price)} sub={usd ? `≈ ${usd}` : c.usdUnavailable} testId="market-price" />
        )}
        <Stat
          label={c.lastRound}
          value={m.price.updatedAt > 0n ? c.updated(formatAge(Number(m.price.updatedAt), Number(now))) : "–"}
          sub={`#${m.price.roundId.toString()}`}
        />
        <Stat label={`${c.funding} (${perpsCopy.units.perHour})`} value={fundingPerHour(m.fundingRate)} sub={c.fundingNote} testId="market-funding" />
        <Stat
          label={`${c.oi} · ${c.oiLong}`}
          value={formatSize(m.inverse, m.longOI)}
          sub={`${c.cap} ${formatSize(m.inverse, capL)} · ${ratioPct(m.longOI, capL)}`}
        />
        <Stat
          label={`${c.oi} · ${c.oiShort}`}
          value={formatSize(m.inverse, m.shortOI)}
          sub={`${c.cap} ${formatSize(m.inverse, capS)} · ${ratioPct(m.shortOI, capS)}`}
        />
        <Stat label={c.perBlockCap} value={formatSats(m.params.perBlockNotionalCapSats)} />
      </div>
      {m.price.singleSource && <p className="text-xs text-ash">{c.capHalved}</p>}
      <p className="text-sm text-ash">{m.inverse ? c.doubleBtc : c.pricedAgainstBtc(ticker)}</p>
      <p className="text-xs text-ash">{c.chartNote}</p>
    </section>
  );
}
