"use client";

import { SablePerpsAbi } from "@sablehood/abi";
import { useEffect, useRef } from "react";
import { perpsCopy } from "@/config";
import { useSound } from "@/components/providers/SoundProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Stepper, type Step } from "@/components/ui/Stepper";
import { formatDuration, formatSats } from "@/lib/format";
import type { PerpsAddresses } from "@/lib/perps/addresses";
import { formatPrice, formatSize } from "@/lib/perps/format";
import { useTx } from "@/lib/perps/hooks";
import type { AccountSnapshot, OrderSnapshot, TradeSnapshot } from "@/lib/perps/reads";
import { cancelReason } from "@/lib/perps/status";

const c = perpsCopy.orders;

export function orderSteps(o: OrderSnapshot, inverse: boolean): Step[] {
  const done = o.outcome.state !== "pending";
  const last: Step =
    o.outcome.state === "executed"
      ? { key: "end", label: c.executed, state: "done", detail: c.executedAt(formatPrice(inverse, o.outcome.price)) }
      : o.outcome.state === "cancelled"
        ? { key: "end", label: c.cancelled, state: "failed", detail: c.reasons[cancelReason(o.outcome.reason)] }
        : { key: "end", label: `${c.executed} / ${c.cancelled}`, state: "pending" };
  return [
    { key: "req", label: c.requested, state: "done" },
    { key: "wait", label: c.waiting, state: done ? "done" : "current" },
    last,
  ];
}

export function OrdersPanel({ a, t, account, signOk }: { a: PerpsAddresses; t: TradeSnapshot; account: AccountSnapshot; signOk: boolean }) {
  const { send, busy } = useTx();
  const fill = useSound("fill");
  const seen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const now = new Map(account.orders.map((o) => [o.id.toString(), o.outcome.state]));
    const prev = seen.current;
    if (prev && account.orders.some((o) => o.outcome.state === "executed" && prev.get(o.id.toString()) === "pending")) fill();
    seen.current = now;
  }, [account.orders, fill]);

  return (
    <section className="card p-5 md:p-6" aria-labelledby="orders-title" data-testid="orders">
      <h2 id="orders-title" className="mb-1 font-display text-2xl text-bone">
        {c.title}
      </h2>
      <p className="mb-4 text-xs text-ash">{c.refunds}</p>
      {account.orders.length === 0 ? (
        <p className="text-ash">{c.none}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {account.orders.map((o) => {
            const m = t.markets[o.market];
            const inverse = m?.inverse ?? false;
            const expired = o.outcome.state === "pending" && t.blockTimestamp > o.requestTime + t.globals.maxExecutionDelaySec;
            return (
              <li key={o.id.toString()} className="rounded-2xl border border-transparent bg-stone/70 p-4" data-testid={`order-${o.id}`} data-state={o.outcome.state}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm text-ash tnum">#{o.id.toString()}</span>
                  <span className="font-semibold text-bone">{m?.name ?? o.market}</span>
                  <Badge tone={o.isLong ? "rise" : "ember"}>{o.isLong ? perpsCopy.ticket.long : perpsCopy.ticket.short}</Badge>
                  <Badge>{o.kind === 0 ? c.increase : c.decrease}</Badge>
                  <span className="font-mono text-xs text-ash tnum">
                    {formatSize(inverse, o.sizeDelta)} · {formatSats(o.collateralDelta)} · {perpsCopy.ticket.acceptable} {formatPrice(inverse, o.acceptablePrice)}
                  </span>
                </div>
                <Stepper steps={orderSteps(o, inverse)} label={c.lifecycle(o.id.toString())} orientation="horizontal" />
                {expired && <p className="mt-2 text-xs text-lamp">{c.expiredHint(formatDuration(Number(t.globals.maxExecutionDelaySec)))}</p>}
                {o.outcome.state === "pending" && (
                  <Button
                    className="mt-3"
                    size="sm"
                    data-testid={`cancel-${o.id}`}
                    disabled={!signOk || busy !== null}
                    onClick={() => send(`${c.cancel} #${o.id}`, { address: a.perps, abi: SablePerpsAbi, functionName: "cancelOrder", args: [o.id] })}
                  >
                    {c.cancel}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
