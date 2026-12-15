"use client";

import { useState } from "react";
import { bridgeCopy, brand } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Stepper, type Step } from "@/components/ui/Stepper";
import { cx } from "@/components/ui/cx";
import { env } from "@/lib/env";
import { formatBtc, formatSats } from "@/lib/format";
import { parseSatsInput, parseWithdrawAddress, receiveRange, withdrawProblems, type AmountUnit } from "@/lib/bridge/amounts";
import { SableBridgeAbi, type BridgeAddresses } from "@/lib/bridge/contracts";
import { txLinks } from "@/lib/bridge/explorers";
import { useBridgeWrite, type SignGate } from "@/lib/bridge/hooks";
import type { AccountView, BridgeOverview, WithdrawalView } from "@/lib/bridge/reads";
import { displayHash, isOverdue, pauseInfo, secondsUntilOverdue } from "@/lib/bridge/state";
import { remaining } from "./OverviewPanel";
import { ChainTxLink, ExplorerLinks, Field, GateNotice, TxStatus } from "./parts";

const w = bridgeCopy.withdraw;
const SYM = brand.satsToken.symbol;
const inputClass = "min-h-11 w-full min-w-0 rounded-lg border border-seam bg-pelt px-3 font-mono text-sm text-bone";

export function WithdrawPanel({
  addrs,
  overview,
  account,
  gate,
  connected,
  onChanged,
}: {
  addrs: BridgeAddresses;
  overview: BridgeOverview;
  account: AccountView | null;
  gate: SignGate;
  connected: boolean;
  onChanged: () => void;
}) {
  const write = useBridgeWrite(onChanged);
  const [unit, setUnit] = useState<AmountUnit>("sats");
  const [amount, setAmount] = useState("");
  const [address, setAddress] = useState("");
  const [fee, setFee] = useState("");
  const [review, setReview] = useState(false);
  const network = env.NEXT_PUBLIC_BTC_NETWORK;
  const paused = pauseInfo(overview.pausedUntil, overview.chainTime).paused;

  const sats = parseSatsInput(amount, unit);
  const maxFee = parseSatsInput(fee, "sats");
  const parsed = parseWithdrawAddress(address, network);
  const problems = withdrawProblems({ sats, maxFeeSats: maxFee, minWithdrawalSats: overview.params.minWithdrawalSats, balance: account?.balance ?? 0n });
  const ready = connected && !!account && parsed.ok && problems.length === 0 && !paused;

  const problemText = (p: (typeof problems)[number]) => (p === "below-min" ? w.problems["below-min"](formatSats(overview.params.minWithdrawalSats)) : w.problems[p]);
  const touched = amount !== "" || fee !== "";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section aria-labelledby="withdraw-title" className="card p-5 md:p-6" data-testid="withdraw-panel">
        <h2 id="withdraw-title" className="font-display text-2xl text-bone">
          {w.title}
        </h2>
        {paused && (
          <Callout tone="warn" className="mt-4">
            <span data-testid="withdraw-paused">{w.paused}</span>
          </Callout>
        )}
        {connected && (
          <dl className="mt-4">
            <Field label={w.balance} value={account ? `${formatSats(account.balance)} ${SYM}` : "…"} testId="sats-balance" />
          </dl>
        )}
        {!connected ? (
          <p className="mt-4 text-ash">{w.connect}</p>
        ) : !review ? (
          <form
            className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) setReview(true);
            }}
          >
            <div>
              <div className="flex items-end justify-between gap-2">
                <label htmlFor="w-amount" className="text-xs text-ash">
                  {w.amount}
                </label>
                <div role="radiogroup" aria-label={w.unitLabel} className="flex gap-1">
                  {(["sats", "btc"] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      role="radio"
                      aria-checked={unit === u}
                      onClick={() => setUnit(u)}
                      className={cx("min-h-11 rounded-lg px-3 text-xs sm:min-h-8", unit === u ? "bg-gild text-on-accent" : "bg-stone text-ash")}
                    >
                      {u === "sats" ? w.unitSats : w.unitBtc}
                    </button>
                  ))}
                </div>
              </div>
              <input id="w-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} className={cx(inputClass, "mt-1")} data-testid="withdraw-amount" />
              {sats !== null && unit === "btc" && <p className="mt-1 text-xs text-ash tnum">{formatSats(sats)}</p>}
            </div>
            <div>
              <label htmlFor="w-address" className="text-xs text-ash">
                {w.address}
              </label>
              <input id="w-address" spellCheck={false} autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} className={cx(inputClass, "mt-1")} data-testid="withdraw-address" />
              <p className={cx("mt-1 text-xs", parsed.ok ? "text-rise" : parsed.reason === "empty" ? "text-ash" : "text-ember")} data-testid="address-check" data-ok={parsed.ok}>
                {parsed.ok
                  ? w.addressOk(parsed.type.toUpperCase())
                  : parsed.reason === "empty"
                    ? w.addressHelp(network)
                    : parsed.reason === "not-withdrawable"
                      ? w.addressNotWithdrawable(parsed.detail ?? "")
                      : w.addressInvalid(parsed.detail ?? "")}
              </p>
            </div>
            <div>
              <label htmlFor="w-fee" className="text-xs text-ash">
                {w.feeCap}
              </label>
              <input id="w-fee" inputMode="numeric" autoComplete="off" value={fee} onChange={(e) => setFee(e.target.value)} className={cx(inputClass, "mt-1")} data-testid="withdraw-fee" />
              <p className="mt-1 text-xs text-ash">{w.feeHelp}</p>
              <p className="mt-1 text-xs text-lamp">{w.feeNoEstimate}</p>
            </div>
            {touched && problems.length > 0 && (
              <ul className="flex flex-col gap-1 text-xs text-ember" data-testid="withdraw-problems">
                {problems.map((p) => (
                  <li key={p}>{problemText(p)}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-col items-start gap-2">
              <Button type="submit" variant="primary" disabled={!ready} data-testid="withdraw-review">
                {w.review}
              </Button>
              <GateNotice gate={gate} />
            </div>
          </form>
        ) : (
          sats !== null &&
          maxFee !== null &&
          parsed.ok && (
            <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="withdraw-review-card">
              <h3 className="text-base text-bone">{w.reviewTitle}</h3>
              <dl className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                <Field label={w.youBurn(SYM)} value={formatSats(sats)} />
                <Field
                  label={w.youReceive}
                  value={w.receiveRange(formatBtc(receiveRange(sats, maxFee).min, { trim: true }), formatBtc(receiveRange(sats, maxFee).max, { trim: true }))}
                />
                <Field label={w.to} value={address.trim()} mono />
                <Field label={w.feeCap} value={formatSats(maxFee)} />
              </dl>
              <p className="text-sm text-ash">{w.burnNote}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={!gate.ok || write.busy || paused || write.state.status === "done"}
                  onClick={() => void write.send({ address: addrs.bridge, abi: SableBridgeAbi, functionName: "requestWithdrawal", args: [parsed.scriptHex, sats, maxFee] })}
                  data-testid="withdraw-confirm"
                >
                  {w.confirm}
                </Button>
                <Button
                  onClick={() => {
                    setReview(false);
                    write.reset();
                    if (write.state.status === "done") {
                      setAmount("");
                      setFee("");
                    }
                  }}
                  disabled={write.busy}
                >
                  {w.back}
                </Button>
              </div>
              <GateNotice gate={gate} />
              <TxStatus state={write.state} />
            </div>
          )
        )}
      </section>

      {account && <WithdrawalList list={account.withdrawals} overview={overview} chainTime={account.chainTime} />}
    </div>
  );
}

function WithdrawalList({ list, overview, chainTime }: { list: WithdrawalView[]; overview: BridgeOverview; chainTime: bigint }) {
  return (
    <section aria-labelledby="wl-title" className="card p-5 md:p-6" data-testid="withdrawal-list">
      <h2 id="wl-title" className="font-display text-2xl text-bone">
        {w.listTitle}
      </h2>
      {list.length === 0 ? (
        <p className="mt-3 text-sm text-ash">{w.empty}</p>
      ) : (
        <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3">
          {list.map((x) => {
            const overdue = isOverdue(x, overview.params.payoutSlaSec, chainTime);
            const btcTxid = x.state === "paid" ? displayHash(x.paidTxid) : null;
            const steps: Step[] = [
              { key: "req", label: w.steps.requested, state: "done" },
              {
                key: "paid",
                label: w.steps.paid,
                state: x.state === "paid" ? "done" : overdue ? "failed" : "current",
                detail:
                  x.state === "paid"
                    ? x.paid
                      ? w.paidAmount(formatSats(x.paid.sats), x.paid.vout)
                      : undefined
                    : overdue
                      ? w.overdue
                      : w.dueIn(remaining(secondsUntilOverdue(x.requestedAt, overview.params.payoutSlaSec, chainTime))),
              },
            ];
            return (
              <li key={String(x.id)} className="rounded-xl border border-seam bg-stone p-4" data-testid="withdrawal-item" data-state={overdue ? "overdue" : x.state}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base text-bone tnum">
                    #{String(x.id)} · {formatSats(x.sats)}
                  </span>
                  {x.state === "paid" ? (
                    <Badge tone="rise" dot>
                      {w.paid}
                    </Badge>
                  ) : overdue ? (
                    <Badge tone="ember" dot>
                      {w.overdueBadge}
                    </Badge>
                  ) : (
                    <Badge tone="lamp" dot>
                      {w.pending}
                    </Badge>
                  )}
                </div>
                {x.queue && (
                  <p className="mt-1 text-xs text-ash" data-testid="queue-position">
                    {x.queue.status === "exact" ? w.queueExact(x.queue.ahead) : w.queueAtLeast(x.queue.ahead)}
                  </p>
                )}
                <div className="mt-3">
                  <Stepper steps={steps} label={`#${String(x.id)}`} orientation="horizontal" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ash">
                  <span>
                    {w.requestTx}: <ChainTxLink hash={x.requestTx} />
                  </span>
                  {x.paid && (
                    <span>
                      {w.payoutProof}: <ChainTxLink hash={x.paid.proofTx} />
                    </span>
                  )}
                </div>
                {btcTxid && (
                  <div className="mt-2">
                    <p className="font-mono text-xs break-all text-ash" data-testid="payout-txid">
                      {w.payoutTxid}: {btcTxid}
                    </p>
                    <ExplorerLinks links={txLinks(btcTxid)} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
