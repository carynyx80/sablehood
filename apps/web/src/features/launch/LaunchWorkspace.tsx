"use client";

import { LaunchRegistryAbi } from "@sablehood/abi";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { type Abi } from "viem";
import { useAccount } from "wagmi";
import { LAUNCH_DEFAULTS, launchCopy, PONS, perpsCopy } from "@/config";
import { WalletButton } from "@/components/shell/WalletButton";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stepper, type Step } from "@/components/ui/Stepper";
import { Field, ReadStatus, Stat, Stats } from "@/features/trade/parts";
import { ContractStub } from "@/components/ui/Provenance";
import { usePersistedState } from "@/hooks/useLocalStorage";
import { activeChainConfig } from "@/lib/chains";
import type { Deployment } from "@/lib/deployments";
import { formatDuration, formatInteger, parseUnits } from "@/lib/format";
import { erc20Abi, ponsCurveAbi, ponsFactoryAbi, ponsLaunchAndBuyAbi } from "@/lib/launch/abi";
import { launchpadAvailability, type LaunchpadAvailability } from "@/lib/launch/availability";
import { quoteBuy, reservedFor, withTolerance } from "@/lib/launch/math";
import { buildTokenParams, findTokenLaunched, percentToBps, randomSalt, validateLaunchForm, type FormError, type LaunchForm } from "@/lib/launch/params";
import { btcPairUsable, launchOpen, NATIVE, readListPage, readTerms, sellableAtLaunch, type LaunchAddresses, type LaunchTerms } from "@/lib/launch/reads";
import { canSign, useDualRead, valueOf } from "@/lib/perps/hooks";
import { amount, HowItWorks, Monogram, PhaseBadge, pct, price, ProgressBar, tokens, Unavailable } from "./parts";
import { useLaunchTx } from "./useLaunchTx";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const LAUNCH_CONTRACTS = ["LaunchRegistry"];

const c = launchCopy;
type Address = `0x${string}`;
type Live = Extract<LaunchpadAvailability, { ok: true }>;

export function availabilityFor(deployment: Deployment | null): LaunchpadAvailability {
  return launchpadAvailability(PONS[activeChainConfig.id], deployment?.contracts.LaunchRegistry ?? null);
}

const addressesOf = (a: Live): LaunchAddresses => ({ factory: a.factory, launchAndBuy: a.launchAndBuy, btc: a.btc, registry: a.registry });

/**
 * /launch: launch a BTC-paired token on Pons, list it, and browse launches made here. The home page's first screen
 * uses `variant="widget"`: the same form and flow (same reads, same transactions), without the terms card, the list
 * of launches and the explainer, which the home page shows in its own way.
 */
export function LaunchWorkspace({ deployment, variant = "page" }: { deployment: Deployment | null; variant?: "page" | "widget" }) {
  const avail = useMemo(() => availabilityFor(deployment), [deployment]);
  const widget = variant === "widget";
  return (
    <div className="flex flex-col gap-8" data-testid={widget ? "launch-widget" : "launch-workspace"}>
      {avail.ok ? <LaunchLive a={avail} widget={widget} /> : <Unavailable a={avail} />}
      {!widget && !avail.ok && <HowItWorks />}
    </div>
  );
}

function PairNotice({ t }: { t: LaunchTerms }) {
  if (!t.registryPairMatches) return <Callout tone="danger">{c.btc.registryPair}</Callout>;
  if (!t.btc.approved) return <Callout tone="warn">{c.btc.notApproved}</Callout>;
  if (!btcPairUsable(t.btc)) return <Callout tone="warn">{c.btc.badEconomics}</Callout>;
  return null;
}

function LaunchLive({ a, widget = false }: { a: Live; widget?: boolean }) {
  const { address } = useAccount();
  const addrs = addressesOf(a);
  const terms = useDualRead(["launch-terms", a.factory, a.registry, a.btc, address ?? ""], (cl, b) => readTerms(cl, addrs, address ?? null, b));
  const t = valueOf(terms.data);
  const form = (
    <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="launch-form">
      <h2 id="launch-form" className="type-h3 text-bone">
        {c.form.title}
      </h2>
      <ReadStatus r={terms.data} testId="launch-terms-read" />
      {t && !t.registryFactoryMatches && <Callout tone="danger">{c.unavailable.noRegistry(activeChainConfig.name)}</Callout>}
      {t && <PairNotice t={t} />}
      {t && btcPairUsable(t.btc) && t.config === null && <Callout tone="warn">{c.terms.noConfig}</Callout>}
      {!address ? (
        <div className="flex flex-col items-start gap-4">
          <p className="type-body text-lichen">{c.form.connect}</p>
          <WalletButton />
        </div>
      ) : t ? (
        <LaunchFlow a={a} t={t} owner={address} signOk={canSign(terms.data) && launchOpen(t)} />
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </section>
  );
  if (widget) return form;
  return (
    <>
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start [&>*]:min-w-0">
        <div className="flex min-w-0 flex-col gap-8 lg:col-span-7">
          {form}
          <HowItWorks />
        </div>
        <TermsCard t={t} factory={a.factory} />
      </div>
      <LaunchList a={a} />
    </>
  );
}

function TermsCard({ t, factory }: { t: LaunchTerms | null; factory: Address }) {
  const sellable = t ? sellableAtLaunch(t) : null;
  return (
    <section className="card flex flex-col gap-4 p-5 md:p-6 lg:col-span-5" aria-labelledby="launch-terms" data-testid="launch-terms">
      <div>
        <h2 id="launch-terms" className="type-h3 text-bone">
          {c.terms.title}
        </h2>
        <div className="type-machine mt-1 text-lichen">
          <span className="inline-flex flex-wrap items-baseline gap-x-2">
            <span className="font-sans text-[0.8125rem] [font-stretch:100%]">{c.terms.readFrom}</span>
            <ContractStub name={c.terms.factoryLabel} address={factory} />
          </span>
        </div>
        <p className="type-small mt-2 text-lichen">{c.terms.lead}</p>
        {t && <p className="type-small mt-1 text-lichen">{t.btc.approved ? c.btc.approved(t.btc.symbol) : c.btc.lead(t.btc.symbol)}</p>}
      </div>
      {!t ? (
        <div className="flex flex-col gap-3" data-testid="launch-terms-loading">
          <p className="type-small text-lichen">{c.terms.reading}</p>
          <Stats>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex min-h-10 items-center justify-between gap-4 py-2.5">
                <Skeleton className="h-3 w-28" label={c.terms.reading} />
                <Skeleton className="h-3 w-20" label={c.terms.reading} />
              </div>
            ))}
          </Stats>
        </div>
      ) : (
        <Stats>
          <Stat label={c.terms.pairAsset} value={t.btc.symbol} sub={c.terms.pairDecimals(t.btc.decimals)} testId="launch-pair" />
          <Stat
            label={c.btc.status}
            value={btcPairUsable(t.btc) ? c.btc.open : c.btc.closed}
            tone={btcPairUsable(t.btc) ? "rise" : "lamp"}
            words
            testId="launch-pair-status"
          />
          <Stat label={c.terms.launchFee} value={amount(t.launchFee, NATIVE)} sub={c.terms.launchFeeNote} testId="launch-fee" />
          {btcPairUsable(t.btc) && <Stat label={c.terms.graduation} value={amount(t.btc.graduationThreshold, t.btc, t.btc.decimals)} testId="launch-graduation" />}
          {t.config && (
            <>
              <Stat label={c.terms.tradeFee} value={pct(t.config.curveFeeBps)} testId="launch-trade-fee" />
              <Stat label={c.terms.supply} value={tokens(t.config.supply, 18, undefined, 0)} />
              {sellable !== null && <Stat label={c.terms.sellable} value={tokens(sellable, 18, undefined, 0)} />}
            </>
          )}
          <Stat label={c.terms.maxCreatorTax} value={pct(t.maxCreatorTaxBps)} />
          {t.canLaunch !== null && (
            <Stat label={c.terms.gate} value={t.canLaunch ? c.terms.gateOpen : c.terms.gateClosed} tone={t.canLaunch ? undefined : "lamp"} words testId="launch-gate" />
          )}
        </Stats>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ launch flow

interface Pending {
  token: Address;
  symbol: string;
}

const emptyForm: LaunchForm = {
  name: "",
  symbol: "",
  description: "",
  logo: "",
  twitter: "",
  telegram: "",
  website: "",
  creatorTaxPct: "",
  buybackEnabled: false,
};

function usePending(owner: Address) {
  const key = `launch-pending:${activeChainConfig.id}:${owner.toLowerCase()}`;
  const [raw, setRaw] = usePersistedState<string>(key, "");
  const pending = useMemo<Pending | null>(() => {
    if (!raw) return null;
    try {
      const p = JSON.parse(raw) as Pending;
      return /^0x[0-9a-fA-F]{40}$/.test(p.token) ? p : null;
    } catch {
      return null;
    }
  }, [raw]);
  return [pending, (p: Pending | null) => setRaw(p ? JSON.stringify(p) : "")] as const;
}

function LaunchFlow({ a, t, owner, signOk }: { a: Live; t: LaunchTerms; owner: Address; signOk: boolean }) {
  const router = useRouter();
  const { send, busy } = useLaunchTx();
  const [form, setForm] = useState<LaunchForm>(emptyForm);
  const [buyIn, setBuyIn] = useState("");
  const [tolPct, setTolPct] = useState(String(LAUNCH_DEFAULTS.toleranceBps / 100));
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = usePending(owner);
  const set = (k: keyof LaunchForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const btc = t.btc;
  const maxTax = Number(t.maxCreatorTaxBps);
  const errors = validateLaunchForm(form, maxTax);
  const buy = buyIn.trim() === "" ? 0n : parseUnits(buyIn, btc.decimals);
  const tol = percentToBps(tolPct);
  const tolOk = tol !== null && tol <= LAUNCH_DEFAULTS.maxToleranceBps;
  const buyOk = buy !== null && (buy === 0n || (t.routerMatches && tolOk));
  const feeOk = t.account !== null && t.account.native >= t.launchFee;
  const btcOk = buy !== null && t.account !== null && t.account.btc >= buy;
  const balanceOk = feeOk && btcOk;
  // An ERC-20 first buy is pulled from the wallet by Pons' router, so it needs an allowance first (Pons docs,
  // "Launching and buying in one transaction"; PonsV2LaunchAndBuy pulls with safeTransferFrom).
  const needsRouterApproval = buy !== null && buy > 0n && t.account !== null && t.account.btcRouterAllowance < buy;
  const can = signOk && busy === null && pending === null;
  const show = (e: FormError) => touched && errors.includes(e);
  const maxTaxText = pct(t.maxCreatorTaxBps);

  async function launch() {
    setTouched(true);
    if (errors.length || !buyOk || buy === null || !t.config || !balanceOk) return;
    if (needsRouterApproval) {
      // Step 1 of 2: allow the router to take exactly the first buy. The form stays filled for step 2.
      await send(c.tx.approveRouter(btc.symbol), { address: a.btc, abi: erc20Abi as Abi, functionName: "approve", args: [a.launchAndBuy, buy] });
      return;
    }
    const params = buildTokenParams(form, owner, t.config.economics, randomSalt());
    const label = c.tx.launch(params.symbol);
    let res;
    if (buy > 0n) {
      const cfg = t.config;
      const q = quoteBuy(
        {
          quoteReserve: btc.phantomQuote,
          tokenReserve: cfg.supply,
          sellableTokens: cfg.supply - reservedFor(cfg.supply, btc.phantomQuote, btc.graduationThreshold),
          feeBps: cfg.curveFeeBps,
          creatorTaxBps: BigInt(params.creatorTaxBps),
        },
        buy,
        0n, // the buy's recipient is the launcher, whom Pons exempts from the opening tax
      );
      // ERC-20 pair: the value is the launch fee only; the router pulls `buy` in BTC from the wallet.
      res = await send(label, {
        address: a.launchAndBuy,
        abi: ponsLaunchAndBuyAbi as Abi,
        functionName: "launchAndBuy",
        args: [params, cfg.id, a.btc, buy, withTolerance(q.tokensOut, BigInt(tol ?? 0)), owner, []],
        value: t.launchFee,
      });
    } else {
      res = await send(label, {
        address: a.factory,
        abi: ponsFactoryAbi as Abi,
        functionName: "launchToken",
        args: [params, t.config.id, a.btc],
        value: t.launchFee,
      });
    }
    if (!res.ok) return;
    const ev = findTokenLaunched(res.receipt.logs, a.factory);
    if (!ev) return;
    setPending({ token: ev.token, symbol: params.symbol });
    setForm(emptyForm);
    setBuyIn("");
    setTouched(false);
  }

  async function list(p: Pending) {
    const res = await send(c.tx.list(p.symbol), { address: a.registry, abi: LaunchRegistryAbi as Abi, functionName: "register", args: [p.token] });
    if (res.ok) {
      setPending(null);
      router.push(`/launch/${p.token}`);
    }
  }

  if (pending) return <ListStep a={a} t={t} p={pending} busy={busy} onList={() => list(pending)} onDismiss={() => setPending(null)} />;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void launch();
      }}
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field id="launch-name" label={c.form.name} help={show("name") ? c.form.errors.name : c.form.nameHelp} value={form.name} onChange={set("name")} inputMode="text" testId="launch-name" />
        <Field id="launch-symbol" label={c.form.symbol} help={show("symbol") ? c.form.errors.symbol : c.form.symbolHelp} value={form.symbol} onChange={set("symbol")} inputMode="text" testId="launch-symbol" />
      </div>
      <div>
        <label htmlFor="launch-description" className="type-label text-lichen">
          {c.form.description}
        </label>
        <textarea
          id="launch-description"
          data-testid="launch-description"
          rows={3}
          value={form.description}
          onChange={(e) => set("description")(e.target.value)}
          aria-describedby="launch-description-help"
          className="field mt-1.5 h-auto py-3"
        />
        <p id="launch-description-help" className="type-small mt-1.5 text-lichen">
          {show("description") ? c.form.errors.description : c.form.descriptionHelp}
        </p>
      </div>
      <Field id="launch-logo" label={c.form.logo} help={show("logo") ? c.form.errors.logo : c.form.logoHelp} value={form.logo} onChange={set("logo")} inputMode="text" testId="launch-logo" />
      <fieldset className="flex flex-col gap-3">
        <legend className="type-label mb-2 text-bone">{c.form.socialsTitle}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="launch-x" label={c.form.twitter} value={form.twitter} onChange={set("twitter")} inputMode="text" />
          <Field id="launch-telegram" label={c.form.telegram} value={form.telegram} onChange={set("telegram")} inputMode="text" />
          <Field id="launch-website" label={c.form.website} value={form.website} onChange={set("website")} inputMode="text" />
        </div>
        <p className="type-small text-lichen">{show("social") ? c.form.errors.social : c.form.socialHelp}</p>
      </fieldset>
      <Field
        id="launch-tax"
        label={c.form.creatorTax}
        help={show("creatorTax") ? c.form.errors.creatorTax(maxTaxText) : c.form.creatorTaxHelp(maxTaxText)}
        value={form.creatorTaxPct}
        onChange={set("creatorTaxPct")}
        inputMode="decimal"
        placeholder="0"
        suffix="%"
        testId="launch-tax"
      />
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={form.buybackEnabled}
          onChange={(e) => setForm((f) => ({ ...f, buybackEnabled: e.target.checked }))}
          className="mt-1 size-4 accent-gild"
          data-testid="launch-buyback"
        />
        <span>
          <span className="block text-bone">{c.form.buyback}</span>
          <span className="type-small block text-lichen">{c.form.buybackHelp}</span>
        </span>
      </label>
      {t.routerMatches && (
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <Field
            id="launch-buy"
            label={c.form.initialBuy}
            help={buy === null ? c.form.errors.initialBuy : c.form.initialBuyHelp(btc.symbol)}
            value={buyIn}
            onChange={setBuyIn}
            inputMode="decimal"
            placeholder="0"
            suffix={btc.symbol}
            testId="launch-buy"
          />
          {buy !== null && buy > 0n && (
            <Field id="launch-tol" label={c.trade.slippage} help={c.trade.slippageHelp} value={tolPct} onChange={setTolPct} inputMode="decimal" suffix="%" />
          )}
        </div>
      )}
      {buy !== null && (
        <p className="type-small text-bone tnum" data-testid="launch-cost">
          {c.form.cost(amount(t.launchFee, NATIVE), buy > 0n ? amount(buy, btc, btc.decimals) : null)}
        </p>
      )}
      {touched && buy !== null && !feeOk && <p className="text-sm text-ember">{c.form.errors.balance}</p>}
      {touched && buy !== null && buy > 0n && !btcOk && <p className="text-sm text-ember">{c.form.errors.btcBalance(btc.symbol)}</p>}
      {needsRouterApproval && <p className="text-xs text-lichen">{c.form.approveRouterHelp(btc.symbol)}</p>}
      {!signOk && <p className="text-xs text-lichen">{perpsCopy.reads.signingOff}</p>}
      <Button type="submit" variant="primary" size="lg" className="self-start" disabled={!can} data-testid="launch-submit">
        {busy ?? (needsRouterApproval ? c.form.approveRouter(btc.symbol) : c.form.submit)}
      </Button>
    </form>
  );
}

function ListStep({ a, t, p, busy, onList, onDismiss }: { a: Live; t: LaunchTerms; p: Pending; busy: string | null; onList: () => void; onDismiss: () => void }) {
  const state = useDualRead(["launch-pending", a.registry, p.token], async (cl, b) => {
    const [listed, rec, block] = await Promise.all([
      cl.readContract({ address: a.registry, abi: LaunchRegistryAbi, functionName: "isRegistered", args: [p.token], blockNumber: b }),
      cl.readContract({ address: a.factory, abi: ponsFactoryAbi, functionName: "getLaunchedToken", args: [p.token], blockNumber: b }),
      cl.getBlock({ blockNumber: b }),
    ]);
    const launchedAt = rec.exists ? await cl.readContract({ address: rec.curve, abi: ponsCurveAbi, functionName: "launchedAt", blockNumber: b }) : 0n;
    return { listed, launchedAt, now: block.timestamp };
  });
  const s = valueOf(state.data);
  const closed = s ? s.launchedAt === 0n || s.now > s.launchedAt + t.registrationWindow : false;
  const steps: Step[] = [
    { key: "launch", label: c.steps.launch, state: "done", detail: c.steps.launched(p.symbol) },
    {
      key: "list",
      label: c.steps.list,
      state: s?.listed ? "done" : closed ? "failed" : "current",
      detail: s?.listed ? c.steps.listed : c.steps.closesIn(formatDuration(Number(t.registrationWindow))),
    },
  ];
  return (
    <div className="flex flex-col gap-5" data-testid="launch-list-step">
      <div>
        <p className="type-h3 text-bone">{c.resume.title}</p>
        <p className="type-small mt-1 text-lichen">{c.resume.body(p.symbol)}</p>
      </div>
      <Stepper steps={steps} label={c.steps.label} />
      <ReadStatus r={state.data} />
      {closed && <Callout tone="warn">{c.resume.closed}</Callout>}
      <div className="flex flex-wrap gap-2">
        {s?.listed ? (
          <Link href={`/launch/${p.token}`} className="u-draw inline-flex min-h-11 items-center font-medium text-bone">
            {c.list.open}
          </Link>
        ) : (
          <Button variant="primary" disabled={busy !== null || closed || !canSign(state.data)} onClick={onList} data-testid="launch-register">
            {busy ?? c.resume.action}
          </Button>
        )}
        <Button variant="ghost" onClick={onDismiss} disabled={busy !== null}>
          {c.resume.dismiss}
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ list

export function LaunchList({ a, title = c.list.title }: { a: Live; title?: string }) {
  const [limit, setLimit] = useState<number>(LAUNCH_DEFAULTS.pageSize);
  const addrs = addressesOf(a);
  const page = useDualRead(["launch-list", a.registry, String(limit)], (cl, b) => readListPage(cl, addrs, BigInt(limit), b));
  const p = valueOf(page.data);
  return (
    <section className="flex flex-col gap-5" aria-labelledby="launch-list" data-testid="launch-list">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="launch-list" className="type-h2 text-bone">
            {title}
          </h2>
          <p className="type-small mt-1 text-lichen">{c.list.lead}</p>
        </div>
        {p && <p className="type-label text-lichen tnum">{c.list.count(formatInteger(p.total))}</p>}
      </div>
      <ReadStatus r={page.data} testId="launch-list-read" />
      {!p ? null : p.cards.length === 0 ? (
        <p className="type-body text-lichen" data-testid="launch-list-empty">
          {c.list.empty}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {p.cards.map((card) => (
            <li key={card.token}>
              <Link
                href={`/launch/${card.token}`}
                className="card flex h-full flex-col gap-4 p-5"
                data-testid="launch-card"
              >
                <div className="flex items-center gap-3">
                  <Monogram symbol={card.symbol} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-bone">{card.name}</p>
                    <p className="type-label truncate text-lichen">{card.symbol}</p>
                  </div>
                  <PhaseBadge phase={card.phase} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-xs text-lichen">
                    <span className="type-label">{c.list.progress}</span>
                    <span className="font-mono [font-stretch:100%]">{pct(card.curve.progressBps)}</span>
                  </div>
                  <ProgressBar bps={card.curve.progressBps} label={`${card.symbol} ${c.list.progress}`} />
                </div>
                <Stats className="border-t border-seam">
                  <Stat label={c.list.price} value={price(card.priceX18, card.quote)} />
                </Stats>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {p && BigInt(limit) < p.total && (
        <div>
          <Button onClick={() => setLimit((l) => l + LAUNCH_DEFAULTS.pageSize)}>{c.list.loadMore}</Button>
        </div>
      )}
    </section>
  );
}
