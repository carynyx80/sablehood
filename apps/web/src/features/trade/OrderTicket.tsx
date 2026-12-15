"use client";

import { SablePerpsAbi } from "@sablehood/abi";
import { useMemo, useState } from "react";
import { perpsCopy, risk } from "@/config";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { cx } from "@/components/ui/cx";
import { WalletButton } from "@/components/shell/WalletButton";
import { formatBps, formatSats } from "@/lib/format";
import type { PerpsAddresses } from "@/lib/perps/addresses";
import { formatLiqPrice, formatPrice, formatSize, satsToUsd, x100 } from "@/lib/perps/format";
import { useTx } from "@/lib/perps/hooks";
import type { MarketBlock } from "@/lib/perps/policy";
import type { AccountSnapshot, MarketSnapshot, TradeGlobals } from "@/lib/perps/reads";
import { statusOf } from "@/lib/perps/status";
import { acceptablePrice, previewOpen, sizeForLeverage } from "@/lib/perps/ticket";
import { Field, Stat, parseInteger } from "./parts";

const c = perpsCopy.ticket;

export function OrderTicket({
  a,
  m,
  g,
  block,
  account,
  connected,
  signOk,
  btcUsd,
}: {
  a: PerpsAddresses;
  m: MarketSnapshot;
  g: TradeGlobals;
  block: MarketBlock | null;
  account: AccountSnapshot | null;
  connected: boolean;
  signOk: boolean;
  btcUsd: bigint | null;
}) {
  const { send, busy } = useTx();
  const [isLong, setLong] = useState(true);
  const [collateralIn, setCollateral] = useState("");
  const maxLev = Number(m.params.maxLeverageX);
  const [lev, setLev] = useState(Math.min(2, maxLev));
  const [tolIn, setTol] = useState(String(risk.perps.acceptablePriceToleranceBps.value));
  const [feeIn, setFee] = useState("");

  const collateral = parseInteger(collateralIn) ?? 0n;
  const execFee = feeIn === "" ? g.minExecutionFee : (parseInteger(feeIn) ?? 0n);
  const tol = parseInteger(tolIn);
  const tolOk = tol !== null && tol >= BigInt(risk.perps.acceptablePriceToleranceBps.min) && tol <= BigInt(risk.perps.acceptablePriceToleranceBps.max);
  const size = useMemo(() => sizeForLeverage(m, g, isLong, collateral, BigInt(lev)), [m, g, isLong, collateral, lev]);
  const preview = useMemo(() => previewOpen(m, g, { isLong, collateral, size }), [m, g, isLong, collateral, size]);
  const accept = preview && tolOk ? acceptablePrice(preview.price, isLong, true, tol!) : null;

  const status = statusOf(m.price.status);
  const hasPosition = account?.positions.some((p) => p.market === m.id) ?? false;
  const free = account?.freeCollateral ?? 0n;
  const enough = collateral + execFee <= free;
  const reasons: string[] = [];
  if (preview) reasons.push(...preview.checks.map((k) => c.checks[k]));
  if (account && collateral > 0n && !enough) reasons.push(c.notEnoughMargin);
  if (execFee < g.minExecutionFee) reasons.push(c.execFeeHelp(formatSats(g.minExecutionFee)));
  if (hasPosition) reasons.push(c.hasPosition);

  const canSubmit =
    signOk && !block && status === "open" && !hasPosition && !!account && !account.closed && preview !== null && preview.checks.length === 0 && enough && accept !== null && execFee >= g.minExecutionFee;

  const submit = async () => {
    if (!accept) return;
    const r = await send(`${isLong ? c.long : c.short} ${m.name}`, {
      address: a.perps,
      abi: SablePerpsAbi,
      functionName: "requestOrder",
      args: [BigInt(m.id), isLong, size, collateral, accept, execFee, 0],
    });
    if (r.ok) setCollateral("");
  };

  return (
    <section className="card flex flex-col gap-4 p-5 md:p-6" aria-labelledby="ticket-title" data-testid="order-ticket">
      <h2 id="ticket-title" className="font-display text-2xl text-bone">
        {c.title}
      </h2>
      <div role="radiogroup" aria-label={c.side} className="grid grid-cols-2 gap-2">
        {[true, false].map((l) => (
          <button
            key={String(l)}
            type="button"
            role="radio"
            aria-checked={isLong === l}
            data-testid={l ? "side-long" : "side-short"}
            onClick={() => setLong(l)}
            className={cx(
              "h-11 rounded-full border text-sm font-semibold transition-colors",
              isLong === l
                ? l
                  ? "border-rise bg-rise text-on-accent shadow-[0_8px_20px_-10px_var(--color-rise)]"
                  : "border-ember bg-ember text-on-accent shadow-[0_8px_20px_-10px_var(--color-ember)]"
                : "border-transparent bg-stone/70 text-ash hover:text-bone",
            )}
          >
            {l ? c.long : c.short}
          </button>
        ))}
      </div>

      <Field id="ticket-collateral" label={c.collateral} help={c.collateralHelp} value={collateralIn} onChange={setCollateral} suffix={perpsCopy.units.sats} testId="ticket-collateral" />

      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor="ticket-leverage" className="text-xs text-ash">
            {c.leverage}
          </label>
          <span className="text-[0.98rem] font-semibold text-bone tnum">
            {lev}× <span className="text-ash">({c.leverageMax(String(maxLev))})</span>
          </span>
        </div>
        <input
          id="ticket-leverage"
          data-testid="ticket-leverage"
          type="range"
          min={1}
          max={maxLev}
          step={1}
          value={lev}
          onChange={(e) => setLev(Number(e.target.value))}
          className="mt-2 h-11 w-full accent-gild"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field id="ticket-tolerance" label={c.toleranceBps} help={c.toleranceHelp} value={tolIn} onChange={setTol} testId="ticket-tolerance" />
        <Field
          id="ticket-fee"
          label={c.execFee}
          help={c.execFeeHelp(formatSats(g.minExecutionFee))}
          value={feeIn}
          placeholder={g.minExecutionFee.toString()}
          onChange={setFee}
          suffix={perpsCopy.units.sats}
          testId="ticket-fee"
        />
      </div>

      {preview && (
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-transparent bg-stone/70 p-4" data-testid="ticket-preview">
          <Stat label={c.size} value={`${formatSize(m.inverse, size)} ${m.inverse ? "" : c.sizeTokens}`.trim()} testId="preview-size" />
          <Stat label={c.notional} value={formatSats(preview.notional)} sub={satsToUsd(preview.notional, btcUsd) ?? undefined} />
          <Stat
            label={c.fee}
            value={formatSats(preview.fee.fee)}
            sub={preview.fee.skewCharge > 0n ? `${c.feeSkew} ${formatSats(preview.fee.skewCharge)}` : preview.fee.skewDiscount > 0n ? `${c.feeDiscount} ${formatSats(preview.fee.skewDiscount)}` : formatBps(m.params.feeBps)}
            testId="preview-fee"
          />
          <Stat label={c.collateralAfter} value={formatSats(preview.collateralAfter)} sub={preview.leverageX100 !== null ? `${x100(preview.leverageX100)}×` : undefined} />
          <Stat label={c.liqPrice} value={formatLiqPrice(m.inverse, isLong, preview.liquidationPrice, c.liqNever)} testId="preview-liq" />
          <Stat label={c.acceptable} value={accept ? formatPrice(m.inverse, accept) : "–"} />
          <p className="col-span-2 text-xs text-ash" title={c.maxPayoutHelp} data-testid="preview-max-payout">
            {c.maxPayout(formatSats(preview.maxPayout))}
          </p>
        </div>
      )}
      {reasons.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-lamp" data-testid="ticket-checks">
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {m.inverse && isLong && <Callout tone="warn">{perpsCopy.trade.doubleBtc}</Callout>}

      {!connected ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-ash">{c.connect}</p>
          <WalletButton />
        </div>
      ) : (
        <>
          {account && account.freeCollateral === 0n && <p className="text-sm text-ash">{c.needMargin}</p>}
          {!signOk && <p className="text-sm text-lamp">{perpsCopy.reads.signingOff}</p>}
          <Button variant="primary" size="lg" disabled={!canSubmit || busy !== null} onClick={submit} data-testid="ticket-submit">
            {c.submit(isLong ? c.long : c.short)}
          </Button>
          <p className="text-xs text-ash">{c.twoStep}</p>
        </>
      )}
    </section>
  );
}
