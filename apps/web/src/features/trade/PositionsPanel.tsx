"use client";

import { SablePerpsAbi } from "@sablehood/abi";
import { useState } from "react";
import { perpsCopy, risk } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { LiquidationBar } from "@/components/ui/LiquidationBar";
import { formatSats, parseUnits } from "@/lib/format";
import type { PerpsAddresses } from "@/lib/perps/addresses";
import { formatLiqPrice, formatPrice, formatSize, satsToUsd, signedSats } from "@/lib/perps/format";
import { useTx } from "@/lib/perps/hooks";
import type { AccountSnapshot, MarketSnapshot, PositionSnapshot, TradeSnapshot } from "@/lib/perps/reads";
import { allowed, statusOf } from "@/lib/perps/status";
import { acceptablePrice, liquidationDistanceBps } from "@/lib/perps/ticket";
import { Field, Stat, parseInteger } from "./parts";

const c = perpsCopy.positions;
const TOL = BigInt(risk.perps.acceptablePriceToleranceBps.value);

export function PositionsPanel({
  a,
  t,
  account,
  signOk,
  btcUsd,
}: {
  a: PerpsAddresses;
  t: TradeSnapshot;
  account: AccountSnapshot;
  signOk: boolean;
  btcUsd: bigint | null;
}) {
  return (
    <section className="card p-5 md:p-6" aria-labelledby="positions-title" data-testid="positions">
      <h2 id="positions-title" className="mb-4 font-display text-2xl text-bone">
        {c.title}
      </h2>
      {account.positions.length === 0 ? (
        <p className="text-ash" data-testid="positions-empty">
          {c.none}
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {account.positions.map((p) => (
            <PositionRow key={p.market} a={a} m={t.markets[p.market]!} p={p} minFee={t.globals.minExecutionFee} free={account.freeCollateral} signOk={signOk && !account.closed} btcUsd={btcUsd} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PositionRow({
  a,
  m,
  p,
  minFee,
  free,
  signOk,
  btcUsd,
}: {
  a: PerpsAddresses;
  m: MarketSnapshot;
  p: PositionSnapshot;
  minFee: bigint;
  free: bigint;
  signOk: boolean;
  btcUsd: bigint | null;
}) {
  const { send, busy } = useTx();
  const [partIn, setPart] = useState("");
  const [addIn, setAdd] = useState("");
  const [removeIn, setRemove] = useState("");
  const h = p.health;
  const st = allowed(statusOf(m.price.status));
  const mark = h?.price ?? m.price.price;
  const dist = h ? liquidationDistanceBps(p.isLong, mark, h.liquidationPrice) : null;
  const feeOk = free >= minFee;

  const order = (label: string, increase: boolean, sizeDelta: bigint, collateralDelta: bigint) =>
    send(label, {
      address: a.perps,
      abi: SablePerpsAbi,
      functionName: "requestOrder",
      args: [BigInt(m.id), p.isLong, sizeDelta, collateralDelta, acceptablePrice(mark, p.isLong, increase, TOL), minFee, increase ? 0 : 1],
    });

  const part = parseUnits(partIn, 18);
  const add = parseInteger(addIn);
  const remove = parseInteger(removeIn);
  const can = signOk && mark > 0n && busy === null;

  return (
    <li className="rounded-2xl border border-transparent bg-stone/70 p-4" data-testid={`position-${m.name}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-bone">{m.name}</span>
        <Badge tone={p.isLong ? "rise" : "ember"}>{p.isLong ? perpsCopy.ticket.long : perpsCopy.ticket.short}</Badge>
        {h?.liquidatable && <Badge tone="ember">{c.liquidatable}</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={c.size} value={formatSize(m.inverse, p.size)} />
        <Stat label={c.entry} value={formatPrice(m.inverse, p.entry)} />
        <Stat label={c.mark} value={mark > 0n ? formatPrice(m.inverse, mark) : "–"} />
        <Stat label={c.collateral} value={formatSats(p.collateral)} />
        {h ? (
          <>
            <Stat label={c.pnl} value={signedSats(h.pnl)} sub={satsToUsd(h.pnl, btcUsd) ?? undefined} tone={h.pnl > 0n ? "rise" : h.pnl < 0n ? "ember" : undefined} testId={`pnl-${m.name}`} />
            <Stat label={c.equity} value={formatSats(h.equity)} sub={`${c.maintenance} ${formatSats(h.maintenance)}`} testId={`equity-${m.name}`} />
            <Stat label={c.fundingDue} value={signedSats(h.fundingDue)} testId={`funding-${m.name}`} />
            <Stat label={c.borrowDue} value={formatSats(h.borrowDue)} testId={`borrow-${m.name}`} />
            <Stat label={c.liqPrice} value={formatLiqPrice(m.inverse, p.isLong, h.liquidationPrice, perpsCopy.ticket.liqNever)} testId={`liq-${m.name}`} />
          </>
        ) : (
          <p className="col-span-2 text-sm text-lamp sm:col-span-4">{c.healthUnavailable}</p>
        )}
      </div>
      {dist !== null && (
        <div className="mt-3">
          <LiquidationBar distanceBps={dist} />
        </div>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Field id={`part-${m.id}`} label={c.closeAmount} value={partIn} onChange={setPart} inputMode="decimal" suffix={m.inverse ? perpsCopy.units.usd : perpsCopy.ticket.sizeTokens} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!can || !st.decrease || !feeOk || !part || part <= 0n} onClick={() => part && order(c.partial, false, part, 0n)}>
              {c.partial}
            </Button>
            <Button size="sm" variant="danger" data-testid={`close-${m.name}`} disabled={!can || !st.decrease || !feeOk} onClick={() => order(c.close, false, p.size, 0n)}>
              {c.close}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Field id={`add-${m.id}`} label={c.addCollateral} value={addIn} onChange={setAdd} suffix={perpsCopy.units.sats} />
          <Button size="sm" disabled={!can || !st.collateralTopUp || !add || add + minFee > free} onClick={() => add && order(c.addCollateral, true, 0n, add)}>
            {c.apply}
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          <Field id={`remove-${m.id}`} label={c.removeCollateral} value={removeIn} onChange={setRemove} suffix={perpsCopy.units.sats} />
          <Button size="sm" disabled={!can || !st.decrease || !feeOk || !remove} onClick={() => remove && order(c.removeCollateral, false, 0n, remove)}>
            {c.apply}
          </Button>
        </div>
      </div>
      <p className="mt-3 text-xs text-ash">{c.closeOnlyHint}</p>
    </li>
  );
}
