"use client";

import { useCallback, useState } from "react";
import { bridgeCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmationNotches } from "@/components/ui/ConfirmationNotches";
import { Stepper, type Step } from "@/components/ui/Stepper";
import { activeChainConfig } from "@/lib/chains";
import { env } from "@/lib/env";
import { formatSats } from "@/lib/format";
import type { ApiResult, DepositsResponse } from "@/lib/bridge/api";
import { parseWithdrawAddress, parseSatsInput } from "@/lib/bridge/amounts";
import { SableBridgeAbi, type BridgeAddresses } from "@/lib/bridge/contracts";
import { txLinks } from "@/lib/bridge/explorers";
import { bridgeSources, useBridgeWrite, usePolledDualRead, type SignGate } from "@/lib/bridge/hooks";
import { dualBlocks, type AccountView, type BlockView, type DepositView } from "@/lib/bridge/reads";
import { confirmationState, displayHash, internalHash, type Confirmations } from "@/lib/bridge/state";
import { ChainTxLink, ExplorerLinks, GateNotice, TxStatus } from "./parts";

const t = bridgeCopy.tracker;
const lower = (h: string) => h.toLowerCase();

function confText(cs: Confirmations): string {
  if (cs.status === "unknown-block") return t.unknownBlock;
  if (cs.status === "not-in-best-chain") return t.staleBlock;
  return `${cs.status === "confirmed" ? t.confirmed(cs.confirmations) : t.confirming(cs.confirmations, cs.needed)} · ${t.atHeight(cs.height)}`;
}

const confs = (b: BlockView | undefined, bestHeight: bigint, minConf: number): Confirmations =>
  b ? confirmationState({ known: b.known, inBestChain: b.inBestChain, height: b.height, bestHeight, minConf }) : { status: "unknown-block" };

export function DepositTracker({
  addrs,
  account,
  bestHeight,
  minConf,
  gate,
  api,
  onChanged,
}: {
  addrs: BridgeAddresses;
  account: AccountView;
  bestHeight: bigint;
  minConf: number;
  gate: SignGate;
  api: ApiResult<DepositsResponse> | null;
  onChanged: () => void;
}) {
  const [checkInput, setCheckInput] = useState("");
  const [checked, setChecked] = useState<`0x${string}` | null>(null);
  const [checkError, setCheckError] = useState(false);

  const proven = new Set(account.deposits.map((d) => `${lower(d.txid)}:${d.vout}`));
  const observed = api?.status === "ok" ? api.data.observedPayments.filter((p) => !proven.has(`${lower(p.txid)}:${p.vout}`)) : [];
  const hashes = [...new Set([...observed.map((p) => p.btcBlockHash).filter((h): h is string => !!h), ...(checked ? [checked] : [])].map(lower))] as `0x${string}`[];
  const blocks = usePolledDualRead(hashes.length ? `blocks:${hashes.join(",")}` : null, () => dualBlocks(bridgeSources(), addrs, hashes), 15_000);
  const blockRead = blocks.result && (blocks.result.status === "agree" || blocks.result.status === "single") ? blocks.result.value : null;
  const blockOf = (h: string | null) => (h && blockRead ? blockRead.blocks.find((b) => lower(b.hash) === lower(h)) : undefined);

  const onCheck = () => {
    const h = internalHash(checkInput);
    setCheckError(!h);
    setChecked(h);
  };

  return (
    <section aria-labelledby="tracker-title" className="card p-5 md:p-6" data-testid="deposit-tracker">
      <h2 id="tracker-title" className="font-display text-2xl text-bone">
        {t.title}
      </h2>
      {account.logsTruncated && <p className="mt-2 text-xs text-lamp">{t.logsTruncated}</p>}

      <h3 className="eyebrow mt-5">{t.observedTitle}</h3>
      <p className="mt-1 text-xs text-ash">{t.observedNote}</p>
      <div className="mt-3" data-testid="observed-payments" data-api={api?.status ?? "loading"}>
        {api === null ? null : api.status === "not-configured" ? (
          <p className="text-sm text-ash">{t.apiOff}</p>
        ) : api.status !== "ok" ? (
          <p className="text-sm text-ash">{t.apiFailed(api.status === "http-error" ? `HTTP ${api.httpStatus}${api.code ? ` ${api.code}` : ""}` : api.status === "unreachable" ? api.error : api.error)}</p>
        ) : observed.length === 0 ? (
          <p className="text-sm text-ash">{t.observedEmpty}</p>
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {observed.map((p) => {
              const cs = p.btcBlockHash ? confs(blockOf(p.btcBlockHash), blockRead?.bestHeight ?? bestHeight, minConf) : null;
              const n = cs && (cs.status === "confirmed" || cs.status === "confirming") ? cs.confirmations : 0;
              const steps: Step[] = [
                { key: "seen", label: t.steps.seen, state: "done", detail: p.status === "mempool" ? t.mempool : undefined },
                { key: "conf", label: t.steps.confirmations, state: cs?.status === "confirmed" ? "done" : "current", detail: cs ? confText(cs) : t.mempool },
                { key: "proven", label: t.steps.proven(activeChainConfig.name), state: "pending" },
                { key: "minted", label: t.steps.minted, state: "pending" },
              ];
              const txid = displayHash(p.txid);
              return (
                <li key={`${p.txid}:${p.vout}`} className="rounded-xl border border-seam bg-stone p-4">
                  <p className="font-mono text-xs break-all text-ash">
                    {txid}:{p.vout}
                  </p>
                  {!p.agreed && <p className="mt-1 text-xs text-lamp">{t.notAgreed}</p>}
                  <div className="mt-3 flex items-center gap-3">
                    <ConfirmationNotches count={n} of={minConf} />
                  </div>
                  <div className="mt-3">
                    <Stepper steps={steps} label={txid} />
                  </div>
                  <div className="mt-2">
                    <ExplorerLinks links={txLinks(txid)} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ul className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-3" data-testid="proven-deposits">
        {account.deposits.length === 0 ? (
          <li className="text-sm text-ash">{t.empty}</li>
        ) : (
          account.deposits.map((d) => <DepositItem key={String(d.id)} d={d} addrs={addrs} bestHeight={bestHeight} minConf={minConf} gate={gate} onChanged={onChanged} />)
        )}
      </ul>

      <form
        className="mt-6 rounded-xl border border-seam bg-stone p-4"
        onSubmit={(e) => {
          e.preventDefault();
          onCheck();
        }}
        data-testid="check-block"
      >
        <p className="text-sm font-medium text-bone">{t.checkTitle}</p>
        <p className="mt-1 text-xs text-ash">{t.checkHelp}</p>
        <label className="mt-3 block text-xs text-ash" htmlFor="check-hash">
          {t.checkLabel}
        </label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            id="check-hash"
            value={checkInput}
            onChange={(e) => setCheckInput(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="min-h-11 w-full min-w-0 rounded-lg border border-seam bg-pelt px-3 font-mono text-sm text-bone"
          />
          <Button type="submit">{t.checkSubmit}</Button>
        </div>
        {checkError && <p className="mt-2 text-xs text-ember">{t.checkInvalid}</p>}
        {checked && (
          <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="check-result">
            {(() => {
              const cs = confs(blockOf(checked), blockRead?.bestHeight ?? bestHeight, minConf);
              const n = cs.status === "confirmed" || cs.status === "confirming" ? cs.confirmations : 0;
              return (
                <>
                  <ConfirmationNotches count={n} of={minConf} />
                  <span className="text-sm text-bone tnum">{blockRead ? confText(cs) : bridgeCopy.read.loading}</span>
                </>
              );
            })()}
          </div>
        )}
      </form>
    </section>
  );
}

function DepositItem({ d, addrs, bestHeight, minConf, gate, onChanged }: { d: DepositView; addrs: BridgeAddresses; bestHeight: bigint; minConf: number; gate: SignGate; onChanged: () => void }) {
  const write = useBridgeWrite(onChanged);
  const cs = confs(d.block, bestHeight, minConf);
  const n = cs.status === "confirmed" || cs.status === "confirming" ? cs.confirmations : 0;
  const txid = displayHash(d.txid);
  const mintedState = d.state === "minted" ? "done" : d.state === "queued" ? "current" : d.state === "overcap" || d.state === "refunded" ? "failed" : "pending";
  const steps: Step[] = [
    { key: "seen", label: t.steps.seen, state: "done" },
    { key: "conf", label: t.steps.confirmations, state: "done", detail: confText(cs) },
    { key: "proven", label: t.steps.proven(activeChainConfig.name), state: "done" },
    { key: "minted", label: t.steps.minted, state: mintedState, detail: d.state === "queued" && d.blocker ? t.queuedWhy[d.blocker] : t.state[d.state] },
  ];
  const tone = d.state === "minted" ? "rise" : d.state === "queued" ? "lamp" : d.state === "refunded" ? "neutral" : "ember";
  return (
    <li className="rounded-xl border border-seam bg-stone p-4" data-testid="deposit-item" data-state={d.state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base text-bone tnum">{formatSats(d.sats)}</span>
        <Badge tone={tone} dot>
          {t.state[d.state]}
        </Badge>
      </div>
      <p className="mt-1 font-mono text-xs break-all text-ash">
        {t.txid}: {txid}:{d.vout}
      </p>
      <div className="mt-3">
        <ConfirmationNotches count={n} of={minConf} sound={false} />
      </div>
      <div className="mt-3">
        <Stepper steps={steps} label={txid} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ash">
        <span>
          {t.proofTx}: <ChainTxLink hash={d.proofTx} />
        </span>
        {d.mintTx && (
          <span>
            {t.mintTx}: <ChainTxLink hash={d.mintTx} />
          </span>
        )}
        <ExplorerLinks links={txLinks(txid)} />
      </div>
      {d.state === "queued" && (
        <div className="mt-3 flex flex-col items-start gap-2">
          <p className="text-xs text-ash">{t.mintQueuedNote}</p>
          <Button
            size="sm"
            variant="primary"
            disabled={!gate.ok || d.blocker !== "none" || write.busy}
            onClick={() => void write.send({ address: addrs.bridge, abi: SableBridgeAbi, functionName: "mintQueued", args: [d.id] })}
            data-testid="mint-queued"
          >
            {t.mintQueued}
          </Button>
          <GateNotice gate={gate} />
          <TxStatus state={write.state} />
        </div>
      )}
      {(d.state === "overcap" || d.state === "refunded") && <Refund d={d} addrs={addrs} gate={gate} onChanged={onChanged} />}
    </li>
  );
}

function Refund({ d, addrs, gate, onChanged }: { d: DepositView; addrs: BridgeAddresses; gate: SignGate; onChanged: () => void }) {
  const write = useBridgeWrite(onChanged);
  const [address, setAddress] = useState("");
  const [fee, setFee] = useState("");
  const parsed = parseWithdrawAddress(address, env.NEXT_PUBLIC_BTC_NETWORK);
  const feeSats = parseSatsInput(fee, "sats");
  const valid = parsed.ok && feeSats !== null && feeSats < d.sats;
  const submit = useCallback(() => {
    if (!parsed.ok || feeSats === null) return;
    void write.send({ address: addrs.bridge, abi: SableBridgeAbi, functionName: "setRefundScript", args: [d.id, parsed.scriptHex, feeSats] });
  }, [parsed, feeSats, write, addrs.bridge, d.id]);
  if (d.state === "refunded") return <p className="mt-3 text-sm text-rise">{t.refundPaid}</p>;
  if (d.refund) return <p className="mt-3 text-sm text-ash">{t.refundSet(formatSats(d.refund.maxFeeSats))}</p>;
  return (
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2">
      <p className="text-sm font-medium text-bone">{t.refundTitle}</p>
      <p className="text-xs text-ash">{t.refundHelp}</p>
      <input
        aria-label={bridgeCopy.withdraw.address}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        className="min-h-11 rounded-lg border border-seam bg-pelt px-3 font-mono text-sm text-bone"
      />
      <input
        aria-label={bridgeCopy.withdraw.feeCap}
        inputMode="numeric"
        value={fee}
        onChange={(e) => setFee(e.target.value)}
        className="min-h-11 rounded-lg border border-seam bg-pelt px-3 font-mono text-sm text-bone"
      />
      <Button size="sm" variant="primary" disabled={!gate.ok || !valid || write.busy} onClick={submit}>
        {t.refundSubmit}
      </Button>
      <GateNotice gate={gate} />
      <TxStatus state={write.state} />
    </div>
  );
}
