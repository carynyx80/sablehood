"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useAccount, usePublicClient, useSendTransaction, useWriteContract } from "wagmi";
import { SOURCES, copy, risk, type TokenConfig } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { formatBps, formatUnits, parseUnits } from "@/lib/format";
import { approvalAmount, checkSlippage, minReceived, percentToBps, priceImpactBps, swapDeadline, type QuotedRoute } from "@/lib/spot/math";
import { deskState, erc20Abi, quoteBestRoute } from "@/lib/spot/quote";
import { buildSwapCalldata } from "@/lib/spot/swap";
import { IconExternal, IconSettings, IconSpot } from "../icons";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { cx } from "../ui/cx";
import { useToast } from "../ui/Toast";

const desk = deskState(activeChainConfig.id);
const PRESETS = [10, 50, 100];

/** Spot desk (section 5.2). Quotes only verified venues and tokens; otherwise explains exactly why not. */
export function SpotDesk() {
  const ready = desk.venue !== null && desk.stockTokens.length > 0 && desk.quoteTokens.length > 0;
  const tokens = useMemo<TokenConfig[]>(() => [...desk.stockTokens, ...desk.quoteTokens], []);
  const [fromSym, setFrom] = useState(tokens[1]?.symbol ?? "");
  const [toSym, setTo] = useState(tokens[0]?.symbol ?? "");
  const [amount, setAmount] = useState("");
  const [slippageBps, setSlippage] = useState(risk.spot.slippageBps.value);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quote, setQuote] = useState<QuotedRoute | null>(null);
  const [decimals, setDecimals] = useState<{ in: number; out: number } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const client = usePublicClient();
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const { sendTransactionAsync } = useSendTransaction();
  const toast = useToast();

  const from = tokens.find((t) => t.symbol === fromSym);
  const to = tokens.find((t) => t.symbol === toSym);

  // Decimals are read on-chain (config never assumes them, V2).
  useEffect(() => {
    if (!ready || !client || !from || !to) return;
    let live = true;
    void Promise.all([
      client.readContract({ address: from.address.value, abi: erc20Abi, functionName: "decimals" }),
      client.readContract({ address: to.address.value, abi: erc20Abi, functionName: "decimals" }),
    ]).then(([a, b]) => live && setDecimals({ in: a, out: b }));
    return () => {
      live = false;
    };
  }, [ready, client, from, to]);

  const amountIn = decimals ? parseUnits(amount, decimals.in) : null;

  useEffect(() => {
    if (!ready || !client || !desk.venue || !from || !to || !amountIn || amountIn <= 0n) {
      setQuote(null);
      return;
    }
    let live = true;
    setQuoting(true);
    const t = setTimeout(() => {
      const venue = desk.venue!;
      const hubs = desk.quoteTokens
        .filter((q) => venue.hubSymbols.length === 0 || venue.hubSymbols.includes(q.symbol))
        .map((q) => q.address.value);
      void quoteBestRoute(client, desk.venue!, { tokenIn: from.address.value, tokenOut: to.address.value, amountIn, hubs })
        .then((r) => live && setQuote(r.best))
        .catch(() => live && setQuote(null))
        .finally(() => live && setQuoting(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ready, client, from, to, amountIn]);

  const impact = quote ? priceImpactBps(quote.amountIn, quote.amountOut, quote.midPriceX18) : null;
  const minOut = quote ? minReceived(quote.amountOut, slippageBps) : null;

  const swap = async () => {
    if (!quote || !minOut || !address || !desk.venue || !from || !amountIn) return;
    try {
      const allowance = await client!.readContract({
        address: from.address.value,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, desk.venue.swapRouter02.value],
      });
      const approve = approvalAmount(allowance, amountIn);
      if (approve !== null) {
        await writeContractAsync({ address: from.address.value, abi: erc20Abi, functionName: "approve", args: [desk.venue.swapRouter02.value, approve] });
      }
      const data = buildSwapCalldata({
        route: quote.route,
        recipient: address,
        amountIn,
        amountOutMinimum: minOut,
        deadline: swapDeadline(Date.now() / 1000),
      });
      await sendTransactionAsync({ to: desk.venue.swapRouter02.value, data });
    } catch (e) {
      toast({ tone: "error", title: copy.spot.swap, body: e instanceof Error ? e.message.split("\n")[0] : undefined });
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:items-start">
      <section aria-label={copy.spot.title} className="card min-w-0 p-4 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-medium text-ash">{copy.spot.title}</h2>
          <Button size="sm" variant="ghost" onClick={() => setSettingsOpen((o) => !o)} aria-expanded={settingsOpen} aria-controls="spot-settings" data-testid="spot-settings">
            <IconSettings width={16} height={16} />
            <span className="tnum">{formatBps(slippageBps)}</span>
          </Button>
        </div>
        <AnimatePresence initial={false}>
          {settingsOpen && (
            <motion.div
              id="spot-settings"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <SlippageSettings value={slippageBps} onChange={setSlippage} />
            </motion.div>
          )}
        </AnimatePresence>

        <TokenField label={copy.spot.from} tokens={tokens} symbol={fromSym} onSymbol={setFrom} amount={amount} onAmount={setAmount} disabled={!ready} />
        <div className="relative z-10 -my-3 flex justify-center">
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              setFrom(toSym);
              setTo(fromSym);
            }}
            aria-label={`${copy.spot.from} ⇄ ${copy.spot.to}`}
            className="grid size-11 place-items-center rounded-xl border border-seam bg-pelt text-ash transition-colors hover:text-bone disabled:opacity-50"
          >
            <IconSpot className="rotate-90" />
          </button>
        </div>
        <TokenField
          label={copy.spot.to}
          tokens={tokens}
          symbol={toSym}
          onSymbol={setTo}
          amount={quote && decimals ? formatUnits(quote.amountOut, decimals.out, { maxFraction: 6 }) : ""}
          readOnly
          disabled={!ready}
        />

        <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-ash">{copy.spot.route}</dt>
          <dd className="text-right text-bone tnum">{quote ? copy.spot.hops(quote.route.hops.length, quote.route.hops.map((h) => formatBps(h.fee / 100)).join(" → ")) : "—"}</dd>
          <dt className="text-ash">{copy.spot.priceImpact}</dt>
          <dd className={cx("text-right tnum", impact !== null && impact > 100n ? "text-lamp" : "text-bone")}>{impact !== null ? formatBps(impact) : "—"}</dd>
          <dt className="text-ash">{copy.spot.minReceived}</dt>
          <dd className="text-right text-bone tnum">{minOut !== null && decimals ? `${formatUnits(minOut, decimals.out, { maxFraction: 6 })} ${toSym}` : "—"}</dd>
          <dt className="text-ash">{copy.spot.slippage}</dt>
          <dd className="text-right text-bone tnum">
            {formatBps(slippageBps)} · {copy.spot.deadline(risk.spot.deadlineSec.value / 60)}
          </dd>
        </dl>

        <Button
          variant="primary"
          size="lg"
          className="mt-6 h-auto! min-h-13 w-full py-3 text-center whitespace-normal!"
          disabled={!ready || !quote || !address || quoting}
          onClick={swap}
          data-testid="spot-swap"
        >
          {ready ? copy.spot.swap : copy.spot.unavailableTitle}
        </Button>
        <p className="mt-3 text-xs text-ash">{copy.spot.approvals}</p>
        <p className="mt-1 text-xs text-ash">{copy.spot.noFee}</p>
      </section>

      <div className="flex min-w-0 flex-col gap-6">
        {!ready && (
          <section className="card p-6" data-testid="spot-unavailable">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl text-bone">{copy.spot.unavailableTitle}</h2>
              <Badge tone="lamp" dot>
                {copy.badges.unverified}
              </Badge>
            </div>
            <p className="mt-2 text-ash">{copy.spot.unavailableBody}</p>
            <p className="mt-5 text-xs tracking-[0.12em] text-ash uppercase">{copy.spot.pending}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {desk.blockers.map((b) => (
                <li key={b.code} className="flex items-start justify-between gap-3 rounded-xl border border-transparent bg-stone/70 px-4 py-3 text-sm">
                  <span className="text-bone/90">{copy.spot.blockers[b.code]}</span>
                  <span className="shrink-0 font-mono text-xs text-lamp">{b.vItems.join(" · ")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Callout tone="info" title={copy.spot.issuer}>
          <p>{copy.spot.issuerNote}</p>
          <a
            href={SOURCES.rhTokenContracts}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-2 inline-flex min-h-11 items-center gap-1 text-gild underline underline-offset-4"
          >
            {copy.spot.issuer} <IconExternal width={12} height={12} />
          </a>
        </Callout>
        <Callout tone="frost">{copy.spot.satsHidden}</Callout>
      </div>
    </div>
  );
}

function TokenField({
  label,
  tokens,
  symbol,
  onSymbol,
  amount,
  onAmount,
  readOnly,
  disabled,
}: {
  label: string;
  tokens: TokenConfig[];
  symbol: string;
  onSymbol: (s: string) => void;
  amount: string;
  onAmount?: (s: string) => void;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  const id = `field-${label.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <div className="rounded-2xl border border-transparent bg-stone/70 p-4">
      <label htmlFor={id} className="text-xs text-ash">
        {label}
      </label>
      <div className="mt-2 flex items-center gap-3">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={amount}
          readOnly={readOnly}
          disabled={disabled}
          onChange={(e) => onAmount?.(e.target.value.replace(/[^\d.]/g, ""))}
          className="min-w-0 flex-1 bg-transparent font-display text-[1.9rem] text-bone outline-none placeholder:text-ash/50 disabled:cursor-not-allowed"
        />
        <select
          aria-label={`${label}: ${copy.spot.selectToken}`}
          value={symbol}
          disabled={disabled || tokens.length === 0}
          onChange={(e) => onSymbol(e.target.value)}
          className="h-11 shrink-0 rounded-xl border border-seam bg-pelt px-3 text-sm text-bone disabled:cursor-not-allowed disabled:opacity-60"
        >
          {tokens.length === 0 && <option value="">{copy.spot.selectToken}</option>}
          {tokens.map((t) => (
            <option key={t.symbol} value={t.symbol}>
              {t.symbol}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function SlippageSettings({ value, onChange }: { value: number; onChange: (bps: number) => void }) {
  const [custom, setCustom] = useState(PRESETS.includes(value) ? "" : (value / 100).toString());
  const parsed = custom ? percentToBps(custom) : null;
  const check = parsed !== null ? checkSlippage(parsed) : null;
  const current = checkSlippage(value);
  const { min, max } = risk.spot.slippageBps;
  return (
    <div className="mb-4 rounded-2xl border border-transparent bg-stone/70 p-4">
      <p id="slip-label" className="text-sm text-bone">
        {copy.spot.slippage}
      </p>
      <p className="mt-0.5 text-xs text-ash">{copy.spot.slippageHelp}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-labelledby="slip-label">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={value === p && !custom}
            onClick={() => {
              setCustom("");
              onChange(p);
            }}
            className={cx(
              "h-11 rounded-xl border px-3.5 text-sm tnum sm:h-9",
              value === p && !custom ? "border-gild bg-gild/9 text-bone" : "border-seam text-ash hover:text-bone",
            )}
          >
            {formatBps(p)}
          </button>
        ))}
        <label className="flex h-11 items-center gap-1 rounded-xl border border-seam px-3 text-sm sm:h-9">
          <input
            inputMode="decimal"
            aria-label={copy.spot.slippage}
            data-testid="slippage-custom"
            value={custom}
            placeholder="0.50"
            onChange={(e) => {
              const v = e.target.value.replace(/[^\d.]/g, "");
              setCustom(v);
              const bps = percentToBps(v);
              if (bps !== null && checkSlippage(bps).ok) onChange(bps);
            }}
            className="w-14 bg-transparent text-right text-bone outline-none tnum"
          />
          <span className="text-ash">%</span>
        </label>
      </div>
      {check && !check.ok && (
        <p className="mt-2 text-xs text-ember" role="alert">
          {copy.spot.slippageInvalid(formatBps(min), formatBps(max))}
        </p>
      )}
      {current.ok && current.warn && (
        <p className="mt-2 text-xs text-lamp" role="status">
          {copy.spot.slippageWarn}
        </p>
      )}
    </div>
  );
}
