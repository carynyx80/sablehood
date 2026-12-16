"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { isAddress, type Abi } from "viem";
import { useAccount } from "wagmi";
import { LAUNCH_DEFAULTS, launchCopy, perpsCopy } from "@/config";
import { IconExternal } from "@/components/icons";
import { WalletButton } from "@/components/shell/WalletButton";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CopyButton } from "@/components/ui/CopyButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { cx } from "@/components/ui/cx";
import { Field, ReadStatus, Stat } from "@/features/trade/parts";
import { explorerAddressUrl } from "@/lib/chains";
import type { Deployment } from "@/lib/deployments";
import { parseUnits, shortAddress } from "@/lib/format";
import { erc20Abi, ponsCurveAbi, ponsTokenAbi } from "@/lib/launch/abi";
import { ponsTokenUrl, type LaunchpadAvailability } from "@/lib/launch/availability";
import { quoteBuy, quoteSell, withTolerance } from "@/lib/launch/math";
import { percentToBps } from "@/lib/launch/params";
import { readTokenView, type LaunchAddresses, type TokenView } from "@/lib/launch/reads";
import { canSign, useDualRead, valueOf } from "@/lib/perps/hooks";
import { availabilityFor } from "./LaunchWorkspace";
import { amount, Monogram, PhaseBadge, pct, price, ProgressBar, tokens, Unavailable } from "./parts";
import { useLaunchTx } from "./useLaunchTx";

const c = launchCopy;
type Address = `0x${string}`;
type Live = Extract<LaunchpadAvailability, { ok: true }>;

/** /launch/<token>: a listed launch's curve, price and trades, read from Pons' contracts. */
export function TokenWorkspace({ deployment, token }: { deployment: Deployment | null; token: string }) {
  const avail = useMemo(() => availabilityFor(deployment), [deployment]);
  const valid = isAddress(token);
  return (
    <div className="flex flex-col gap-8" data-testid="token-workspace">
      <Link href="/launch" className="text-sm text-lichen underline underline-offset-2 hover:text-bone">
        {c.token.back}
      </Link>
      {!avail.ok ? <Unavailable a={avail} /> : !valid ? <NotListed /> : <TokenLive a={avail} token={token as Address} />}
    </div>
  );
}

function NotListed() {
  return (
    <section className="card flex flex-col gap-2 p-5 md:p-6" data-testid="token-not-listed">
      <h2 className="font-display text-2xl text-bone">{c.token.notListed}</h2>
      <p className="text-lichen">{c.token.notListedBody}</p>
    </section>
  );
}

function TokenLive({ a, token }: { a: Live; token: Address }) {
  const { address } = useAccount();
  const addrs: LaunchAddresses = { factory: a.factory, launchAndBuy: a.launchAndBuy, btc: a.btc, registry: a.registry };
  const snap = useDualRead(["launch-token", a.registry, token, address ?? ""], (cl, b) => readTokenView(cl, addrs, token, address ?? null, b));
  const v = valueOf(snap.data);
  if (!v) return <ReadStatus r={snap.data} testId="token-read" />;
  if (!v.listed || !v.card) return <NotListed />;
  const card = v.card;
  const cv = card.curve;
  const ponsUrl = a.tokenPageBase ? ponsTokenUrl(a.tokenPageBase, token) : null;
  const q = card.quote;

  return (
    <>
      <ReadStatus r={snap.data} testId="token-read" />
      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <section className="card flex flex-col gap-6 p-5 md:p-6" aria-labelledby="token-title">
          <div className="flex items-start gap-4">
            <Monogram symbol={card.symbol} size="lg" />
            <div className="min-w-0 flex-1">
              <h2 id="token-title" className="font-display text-3xl text-bone">
                {card.name}
              </h2>
              <p className="type-label text-lichen">{card.symbol}</p>
            </div>
            <PhaseBadge phase={card.phase} />
          </div>
          {v.description && <p className="whitespace-pre-line leading-relaxed text-lichen">{v.description}</p>}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="text-lichen">{c.token.progress}</span>
              <span className="text-bone tnum" data-testid="token-progress">
                {pct(cv.progressBps)}
              </span>
            </div>
            <ProgressBar bps={cv.progressBps} label={c.token.progress} testId="token-progress-bar" />
            <p className="text-xs text-lichen tnum" data-testid="token-raised">
              {c.token.raised} {amount(cv.realQuoteReserve, q, q.decimals)} {c.token.of} {amount(cv.graduationThreshold, q, q.decimals)}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat label={c.token.price} value={price(card.priceX18, q)} sub={c.token.priceNote} testId="token-price" />
            <Stat label={c.terms.pairAsset} value={q.symbol} sub={c.terms.pairDecimals(q.decimals)} />
            <Stat label={c.token.sold} value={tokens(cv.launchSupply - cv.reservedTokens - cv.sellableTokens, card.decimals, undefined, 0)} />
            <Stat label={c.token.supply} value={tokens(cv.launchSupply, card.decimals, undefined, 0)} />
            <Stat label={c.token.fee} value={pct(cv.feeBps)} />
            <Stat label={c.token.creatorTax} value={pct(cv.creatorTaxBps)} />
            <Stat label={c.token.launchedAt} value={new Date(Number(cv.launchedAt) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC"} />
          </div>

          <AddressRow label={c.token.creator} value={card.creator} />
          <AddressRow label={c.token.contract} value={token} />
          {v.curveAddress && <AddressRow label={c.token.curve} value={v.curveAddress} />}

          <div className="flex flex-wrap gap-3">
            {ponsUrl && (
              <a href={ponsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 font-medium text-bone underline decoration-gild decoration-2 underline-offset-4" data-testid="token-pons-link">
                {c.token.viewOnPons} <IconExternal width={14} height={14} />
              </a>
            )}
            <a href={explorerAddressUrl(token)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 text-lichen underline underline-offset-2 hover:text-bone">
              {c.token.explorer} <IconExternal width={14} height={14} />
            </a>
          </div>
          <Socials v={v} />
        </section>

        <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="trade-title">
          <h2 id="trade-title" className="font-display text-2xl text-bone">
            {c.trade.title}
          </h2>
          {card.phase === 2 ? (
            <Callout>{c.token.graduated}</Callout>
          ) : card.phase === 1 ? (
            <Callout tone="warn">{c.token.graduating}</Callout>
          ) : card.phase === 3 ? (
            <Callout tone="warn">{c.token.rescued}</Callout>
          ) : !address ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-lichen">{c.trade.connect}</p>
              <WalletButton />
            </div>
          ) : v.account && v.curveAddress ? (
            <TradePanel v={v} curve={v.curveAddress} token={token} owner={address} signOk={canSign(snap.data)} />
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </section>
      </div>
    </>
  );
}

function AddressRow({ label, value }: { label: string; value: Address }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-lichen">{label}</span>
      <span className="flex items-center gap-2">
        <a href={explorerAddressUrl(value)} target="_blank" rel="noreferrer noopener" className="font-mono text-sm text-bone underline decoration-seam underline-offset-2">
          {shortAddress(value)}
        </a>
        <CopyButton value={value} />
      </span>
    </div>
  );
}

/** Creator-supplied links, shown as text only when they are plain https URLs. */
function Socials({ v }: { v: TokenView }) {
  if (!v.socials) return null;
  const entries = Object.entries(v.socials).filter(([, url]) => /^https:\/\/[^\s"'<>]+$/.test(url));
  if (entries.length === 0) return null;
  return (
    <div>
      <p className="text-xs text-lichen">{c.token.links}</p>
      <ul className="mt-1 flex flex-col gap-1">
        {entries.map(([k, url]) => (
          <li key={k}>
            <a href={url} target="_blank" rel="noreferrer noopener nofollow ugc" className="break-all text-sm text-bone underline decoration-seam underline-offset-2">
              {url}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TradePanel({ v, curve, token, owner, signOk }: { v: TokenView; curve: Address; token: Address; owner: Address; signOk: boolean }) {
  const card = v.card!;
  const cv = card.curve;
  const acct = v.account!;
  const { send, busy } = useLaunchTx();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amountIn, setAmountIn] = useState("");
  const [tolPct, setTolPct] = useState(String(LAUNCH_DEFAULTS.toleranceBps / 100));
  const q = card.quote;
  const decimals = side === "buy" ? q.decimals : card.decimals;
  const amt = amountIn.trim() === "" ? null : parseUnits(amountIn, decimals);
  const tol = percentToBps(tolPct);
  const tolOk = tol !== null && tol <= LAUNCH_DEFAULTS.maxToleranceBps;
  const buyClosed = cv.sellableTokens === 0n;
  const sellClosed = cv.readyToGraduate || cv.graduated;

  const buyQ = side === "buy" && amt && amt > 0n ? quoteBuy(cv, amt, acct.snipeBps) : null;
  const sellQ = side === "sell" && amt && amt > 0n ? quoteSell(cv, amt) : null;
  const balance = side === "buy" ? acct.quote : acct.tokens;
  const overBalance = amt !== null && amt > balance;
  // A buy against an ERC-20 quote asset (the BTC token) is pulled by the curve: approve it, then buy with no value.
  // A sell is always pulled by the curve: approve the launch token first.
  const needsApproval =
    amt !== null && amt > 0n && (side === "sell" ? acct.allowance < amt : !q.native && acct.quoteAllowance < amt);
  const can = signOk && busy === null && tolOk && amt !== null && amt > 0n && !overBalance && (side === "buy" ? !buyClosed : !sellClosed);

  async function submit() {
    if (!can || tol === null || amt === null) return;
    if (side === "buy" && buyQ) {
      if (needsApproval) {
        await send(c.tx.approve(q.symbol), { address: q.token, abi: erc20Abi as Abi, functionName: "approve", args: [curve, amt] });
        return;
      }
      const r = await send(c.tx.buy(card.symbol), {
        address: curve,
        abi: ponsCurveAbi as Abi,
        functionName: "buy",
        args: [amt, withTolerance(buyQ.tokensOut, BigInt(tol)), owner],
        ...(q.native ? { value: amt } : {}),
      });
      if (r.ok) setAmountIn("");
    } else if (side === "sell" && sellQ) {
      if (needsApproval) {
        await send(c.tx.approve(card.symbol), { address: token, abi: ponsTokenAbi as Abi, functionName: "approve", args: [curve, amt] });
        return;
      }
      const r = await send(c.tx.sell(card.symbol), {
        address: curve,
        abi: ponsCurveAbi as Abi,
        functionName: "sell",
        args: [amt, withTolerance(sellQ.quoteOut, BigInt(tol)), owner],
      });
      if (r.ok) setAmountIn("");
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="token-trade">
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-field bg-peat p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={side === s}
            onClick={() => {
              setSide(s);
              setAmountIn("");
            }}
            className={cx("h-10 rounded-sm text-sm font-medium transition-colors", side === s ? "bg-moss text-bone" : "text-lichen hover:text-bone")}
            data-testid={`trade-${s}`}
          >
            {s === "buy" ? c.trade.buy : c.trade.sell}
          </button>
        ))}
      </div>
      {side === "buy" && buyClosed && <Callout tone="warn">{c.trade.buyClosed}</Callout>}
      {side === "sell" && sellClosed && <Callout tone="warn">{c.trade.sellClosed}</Callout>}
      <Field
        id="trade-amount"
        label={side === "buy" ? c.trade.pay : c.trade.sellAmount}
        help={`${c.trade.balance}: ${side === "buy" ? amount(acct.quote, q, q.decimals) : tokens(acct.tokens, card.decimals, card.symbol, 4)}`}
        value={amountIn}
        onChange={setAmountIn}
        inputMode="decimal"
        suffix={side === "buy" ? q.symbol : card.symbol}
        testId="trade-amount"
      />
      <Field id="trade-tol" label={c.trade.slippage} help={c.trade.slippageHelp} value={tolPct} onChange={setTolPct} inputMode="decimal" suffix="%" />
      {side === "buy" && acct.snipeBps > 0n && <Callout tone="warn">{c.trade.snipe(pct(acct.snipeBps))}</Callout>}
      {side === "buy" && needsApproval && <p className="text-xs text-lichen">{c.trade.approveFirst(q.symbol)}</p>}
      <div className="rounded-field border border-seam p-4" data-testid="trade-quote">
        {buyQ && tol !== null ? (
          <div className="grid grid-cols-2 gap-3">
            <Stat label={c.trade.estimate} value={tokens(buyQ.tokensOut, card.decimals, card.symbol, 2)} />
            <Stat label={c.trade.receive} value={tokens(withTolerance(buyQ.tokensOut, BigInt(tolOk ? tol : 0)), card.decimals, card.symbol, 2)} />
            <Stat label={c.trade.fees} value={amount(buyQ.fees, q, q.decimals)} />
            {buyQ.refund > 0n && <Stat label={c.trade.refund} value={amount(buyQ.refund, q, q.decimals)} tone="lamp" />}
          </div>
        ) : sellQ && tol !== null ? (
          <div className="grid grid-cols-2 gap-3">
            <Stat label={c.trade.estimate} value={amount(sellQ.quoteOut, q, q.decimals)} />
            <Stat label={c.trade.receive} value={amount(withTolerance(sellQ.quoteOut, BigInt(tolOk ? tol : 0)), q, q.decimals)} />
            <Stat label={c.trade.fees} value={amount(sellQ.fees, q, q.decimals)} />
          </div>
        ) : (
          <p className="text-sm text-lichen">{c.trade.noQuote}</p>
        )}
      </div>
      {overBalance && <p className="text-sm text-ember">{c.form.errors.balance}</p>}
      {!signOk && <p className="text-xs text-lichen">{perpsCopy.reads.signingOff}</p>}
      <Button variant="primary" size="lg" disabled={!can} onClick={() => void submit()} data-testid="trade-submit">
        {busy ?? (needsApproval ? c.tx.approve(side === "buy" ? q.symbol : card.symbol) : side === "buy" ? c.trade.buy : c.trade.sell)}
      </Button>
    </div>
  );
}
