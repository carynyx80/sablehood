"use client";

import { bridgeCopy, brand } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { formatBtc, formatDuration, formatInteger, formatSats } from "@/lib/format";
import type { BridgeOverview } from "@/lib/bridge/reads";
import { bucketInfo, pauseInfo } from "@/lib/bridge/state";
import { Field } from "./parts";

const c = bridgeCopy.overview;

/** Coarse remaining time: "13 d 4 h", "2 h 5 min", "40 s". */
export function remaining(sec: number): string {
  if (sec >= 86_400) return `${Math.floor(sec / 86_400)} d ${Math.floor((sec % 86_400) / 3600)} h`;
  if (sec >= 3600) return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`;
  if (sec >= 60) return `${Math.floor(sec / 60)} min`;
  return `${sec} s`;
}

export const utc = (unixSec: number) => new Date(unixSec * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

/** Pause state (with its automatic expiry), safety stops, the rolling mint limit and the caps. */
export function OverviewPanel({ o }: { o: BridgeOverview }) {
  const pause = pauseInfo(o.pausedUntil, o.chainTime);
  const bucket = bucketInfo(o.params, o.availableMintCapacity, o.rateWindow);
  const sats = (v: bigint) => formatSats(v);
  return (
    <section aria-labelledby="bridge-overview" className="card p-5 md:p-6" data-testid="bridge-overview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="bridge-overview" className="font-display text-2xl text-bone">
          {c.title}
        </h2>
        {pause.paused ? (
          <Badge tone="lamp" dot>
            <span data-testid="bridge-paused">{c.paused}</span>
          </Badge>
        ) : (
          <Badge tone={o.blocker === "none" ? "rise" : "lamp"} dot>
            {o.blocker === "none" ? c.active : c.queuing}
          </Badge>
        )}
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3">
        {pause.paused && (
          <Callout tone="warn" title={c.pausedTitle}>
            <p data-testid="pause-expiry">{c.pausedBody(utc(pause.until!), remaining(pause.remainingSec!))}</p>
            <p className="mt-1">{c.pausedStopped}</p>
            <p className="mt-1">{c.pausedStill}</p>
          </Callout>
        )}
        {o.anyOverdue && (
          <Callout tone="danger" title={c.overdueTitle}>
            <span data-testid="bridge-overdue">{c.overdue(formatDuration(o.params.payoutSlaSec))}</span>
          </Callout>
        )}
        {!o.reserveHealthy && (
          <Callout tone="danger" title={c.unhealthyTitle}>
            <span data-testid="bridge-unhealthy">{c.unhealthy}</span>
          </Callout>
        )}
        {!pause.paused && o.blocker !== "none" && <p className="text-sm text-ash" data-testid="mint-blocker">{c.blocker[o.blocker]}</p>}
      </div>

      <div className="mt-5" data-testid="mint-bucket">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-bone">{c.bucket}</p>
          <p className="text-xs text-ash tnum">{bucket.secondsToFull === 0 ? c.bucketFull : c.bucketRefills(remaining(bucket.secondsToFull))}</p>
        </div>
        <div
          role="meter"
          aria-label={c.available}
          aria-valuemin={0}
          aria-valuemax={Number(bucket.capacity)}
          aria-valuenow={Number(bucket.available)}
          aria-valuetext={`${sats(bucket.available)} / ${sats(bucket.capacity)}`}
          className="mt-2 h-2.5 overflow-hidden rounded-full border border-transparent bg-stone/70"
        >
          <div className="h-full rounded-full bg-gild transition-[width] duration-500" style={{ width: `${Math.round(bucket.fill * 100)}%` }} />
        </div>
        <p className="mt-2 text-xs text-ash tnum">{c.bucketDetail(sats(o.params.mintLimitPer24hSats), sats(bucket.refillPerHour))}</p>
      </div>

      <dl className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <Field label={c.available} value={sats(bucket.available)} testId="available-capacity" />
        <Field label={c.headroom} value={<span title={c.headroomNote}>{sats(o.mintHeadroom)}</span>} />
        <Field label={c.supply(brand.satsToken.symbol)} value={`${sats(o.totalSupply)} / ${sats(o.params.globalSupplyCapSats)}`} />
        <Field label={c.perDeposit} value={`${formatBtc(o.params.perDepositCapSats, { trim: true })} · ${sats(o.params.perDepositCapSats)}`} />
        <Field label={c.minDeposit} value={sats(o.params.minDepositSats)} />
        <Field label={c.minWithdrawal} value={sats(o.params.minWithdrawalSats)} />
        <Field label={c.minConf} value={formatInteger(o.params.minConf)} />
        <Field label={c.payoutSla} value={formatDuration(o.params.payoutSlaSec)} />
        <Field label={c.relayTip} value={formatInteger(o.bestHeight)} testId="relay-tip" />
        <Field label={c.queued} value={sats(o.queuedSats)} />
        <Field label={c.owed} value={sats(o.unpaidWithdrawalSats)} />
      </dl>
    </section>
  );
}
