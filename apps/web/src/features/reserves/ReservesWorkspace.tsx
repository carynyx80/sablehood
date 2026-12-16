"use client";

import { useEffect, useMemo, useState } from "react";
import { brand, bridgeCopy, reservesCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { Skeleton } from "@/components/ui/Skeleton";
import type { Deployment } from "@/lib/deployments";
import { env } from "@/lib/env";
import { formatAge, formatBps, formatDuration, formatInteger, formatSats, shortAddress } from "@/lib/format";
import { apiGet, reservesSchema, type ApiResult, type ReservesResponse } from "@/lib/bridge/api";
import { bridgeAddresses, type BridgeAddresses } from "@/lib/bridge/contracts";
import { activeCustody } from "@/lib/bridge/custody";
import { addressLinks, txLinks } from "@/lib/bridge/explorers";
import { bridgeSources, usePolledDualRead } from "@/lib/bridge/hooks";
import { dualReserves, type ReservesView } from "@/lib/bridge/reads";
import { checkInclusion, compareWithAttestation, parseUtxoList, type InclusionResult, type PublishedUtxo } from "@/lib/bridge/reserves";
import { coverageBps, displayHash } from "@/lib/bridge/state";
import { scriptToAddress, hexToBytes } from "@sablehood/btc";
import { readValue } from "../bridge/BridgeWorkspace";
import { ChainTxLink, ExplorerLinks, Field, ReadStateLine } from "../bridge/parts";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const RESERVES_CONTRACTS = ["ReserveLedger", "SableSats", "SableBridge", "BtcHeaderRelay", "DepositRegistry"];

export interface ReservesWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

const r = reservesCopy;
const custody = activeCustody();
const inputClass = "field h-11 px-3 font-mono text-sm";

/** Proof of reserves (sections 6.3, 6.5): health from ReserveLedger, the attested list and checks anyone can run. */
export function ReservesWorkspace({ deployment }: ReservesWorkspaceProps) {
  const addrs = bridgeAddresses(deployment);
  if (!addrs) return <NotDeployed contracts={RESERVES_CONTRACTS} />;
  return <Live addrs={addrs} />;
}

function Live({ addrs }: { addrs: BridgeAddresses }) {
  const read = usePolledDualRead("reserves", () => dualReserves(bridgeSources(), addrs), 20_000);
  const [api, setApi] = useState<ApiResult<ReservesResponse> | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void apiGet("/v1/reserves", reservesSchema, { signal: ctrl.signal }).then(setApi);
    return () => ctrl.abort();
  }, []);
  const v = readValue(read.result);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6" data-testid="reserves-workspace">
      <ReadStateLine result={read.result} loading={read.loading} onRefresh={read.refresh} testId="reserves-read-state" />
      {!v ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <>
          <Health v={v} />
          <UtxoSection v={v} api={api} />
          <History v={v} />
          <CustodyCard />
          <Scripts v={v} />
          <p className="text-xs text-lichen">{r.btcSideNote}</p>
        </>
      )}
    </div>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-field bg-peat px-3.5 py-2.5 text-sm">
      <span className="min-w-0 flex-1 text-bone">{label}</span>
      <span className="shrink-0">
        <Badge tone={ok ? "rise" : "ember"} dot>
          {ok ? r.conditionMet : r.conditionNot}
        </Badge>
      </span>
    </li>
  );
}

function Health({ v }: { v: ReservesView }) {
  const owed = v.totalSupply + v.unpaidWithdrawalSats;
  const ratio = coverageBps(v.latest.totalSats, owed);
  const nowSec = Number(v.chainTime);
  return (
    <section aria-labelledby="health-title" className="card p-5 md:p-6" data-testid="reserve-health" data-healthy={v.healthy}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="health-title" className="font-display text-2xl text-bone">
          {r.healthTitle}
        </h2>
        <Badge tone={v.healthy ? "rise" : "ember"} dot>
          {v.healthy ? r.healthy : r.unhealthy}
        </Badge>
      </div>
      {!v.latest.exists ? (
        <Callout tone="warn" title={r.noAttestation} className="mt-4">
          {r.noAttestationBody}
        </Callout>
      ) : (
        <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
          <Check ok={v.status.covered} label={r.conditions.covered} />
          <Check ok={v.status.confirmed} label={r.conditions.confirmed(v.minConf)} />
          <Check ok={v.status.fresh} label={r.conditions.fresh(formatDuration(Number(v.maxAttestationAge)))} />
        </ul>
      )}

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="type-label text-lichen">{r.owedTitle}</h3>
          <dl className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            <Field label={r.supply(brand.satsToken.symbol)} value={formatSats(v.totalSupply)} testId="sats-supply" />
            <Field label={r.unpaid} value={formatSats(v.unpaidWithdrawalSats)} />
            <Field label={r.owed} value={formatSats(owed)} testId="owed" />
            <Field label={r.queued} value={formatSats(v.queuedSats)} />
            <Field label={r.overCap} value={formatSats(v.overCapUnrefundedSats)} />
          </dl>
        </div>
        <div className="min-w-0">
          <h3 className="type-label text-lichen">{r.attestedTitle}</h3>
          {v.latest.exists ? (
            <dl className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
              <Field label={r.attested} value={formatSats(v.latest.totalSats)} testId="attested-total" />
              <Field label={r.ratio} value={ratio === null ? r.ratioNone : formatBps(ratio)} />
              <Field label={r.btcHeight} value={formatInteger(v.latest.btcHeight)} />
              <Field label={r.btcBlock} value={displayHash(v.latest.blockHash)} mono />
              <Field label={r.age} value={formatAge(Number(v.latest.attestedAt), nowSec)} />
              <Field label={r.confirmations} value={formatInteger(v.attestedConfirmations)} />
              <Field label={r.root} value={v.latest.utxoSetRoot} mono testId="onchain-root" />
            </dl>
          ) : (
            <p className="mt-2 text-sm text-lichen">{r.noAttestation}</p>
          )}
        </div>
      </div>
      <p className="mt-5 text-sm text-lichen">{r.claimNote}</p>
    </section>
  );
}

function scriptAddress(script: string): string | null {
  try {
    return scriptToAddress(hexToBytes(script.replace(/^0x/, "")), env.NEXT_PUBLIC_BTC_NETWORK);
  } catch {
    return null;
  }
}

function UtxoSection({ v, api }: { v: ReservesView; api: ApiResult<ReservesResponse> | null }) {
  const [pasted, setPasted] = useState("");
  const [own, setOwn] = useState<PublishedUtxo[] | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);

  const published = useMemo(() => {
    if (api?.status !== "ok" || !api.data.snapshot?.utxos) return null;
    const p = parseUtxoList(api.data.snapshot.utxos);
    return p.ok ? { utxos: p.utxos, root: api.data.snapshot.utxoSetRoot } : null;
  }, [api]);
  const list = own ?? published?.utxos ?? null;
  const cmp = useMemo(() => (list && v.latest.exists ? compareWithAttestation(list, v.latest) : null), [list, v.latest]);
  const stale = !own && published && published.root.toLowerCase() !== v.latest.utxoSetRoot.toLowerCase();

  let apiLine: string | null = null;
  if (api === null) apiLine = null;
  else if (api.status === "not-configured") apiLine = r.listApiOff;
  else if (api.status !== "ok") apiLine = r.listApiFailed(api.status === "http-error" ? `HTTP ${api.httpStatus}${api.code ? ` ${api.code}` : ""}` : api.error);
  else if (!api.data.snapshot?.utxos) apiLine = r.listNone;

  return (
    <section aria-labelledby="utxo-title" className="card p-5 md:p-6" data-testid="utxo-section">
      <h2 id="utxo-title" className="font-display text-2xl text-bone">
        {r.listTitle}
      </h2>
      <p className="mt-1 text-sm text-lichen">{r.listNote}</p>
      {apiLine && (
        <p className="mt-3 text-sm text-lichen" data-testid="utxo-api-state">
          {apiLine}
        </p>
      )}
      {stale && <p className="mt-3 text-sm text-lamp">{r.listStale}</p>}

      {cmp && (
        <div className="mt-4 flex flex-wrap gap-2" data-testid="recompute-result" data-root-match={cmp.rootMatches} data-total-match={cmp.totalMatches}>
          <Badge tone="neutral">{r.recomputed}</Badge>
          <Badge tone={cmp.rootMatches ? "rise" : "ember"} dot>
            {cmp.rootMatches ? r.rootMatch : r.rootDiffer}
          </Badge>
          <Badge tone={cmp.totalMatches ? "rise" : "ember"} dot>
            {cmp.totalMatches ? r.totalMatch : r.totalDiffer}
          </Badge>
          <span className="w-full text-xs text-lichen">
            <span className="block font-mono break-all">{cmp.root}</span>
            <span className="block tnum">{formatSats(cmp.total)}</span>
          </span>
        </div>
      )}

      {list && list.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs" data-testid="utxo-table">
            <thead className="text-lichen">
              <tr>
                <th className="py-2 pr-3 font-normal">{r.cols.outpoint}</th>
                <th className="py-2 pr-3 font-normal">{r.cols.value}</th>
                <th className="py-2 pr-3 font-normal">{r.cols.script}</th>
                <th className="py-2 font-normal">{r.cols.check}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-seam">
              {list.map((u) => {
                const txid = u.txid.replace(/^0x/, "").toLowerCase();
                const a = scriptAddress(u.script);
                return (
                  <tr key={`${txid}:${u.vout}`}>
                    <td className="py-2 pr-3 font-mono break-all text-bone">
                      {shortAddress(txid, 10, 8)}:{u.vout}
                    </td>
                    <td className="py-2 pr-3 text-bone tnum">{formatSats(BigInt(u.valueSats))}</td>
                    <td className="py-2 pr-3 font-mono break-all text-lichen">{a ?? shortAddress(u.script, 10, 6)}</td>
                    <td className="py-2">
                      <ExplorerLinks links={[...txLinks(txid), ...(a ? addressLinks(a) : [])]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <form
        className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const p = parseUtxoList(pasted);
          if (p.ok) {
            setOwn(p.utxos);
            setPasteError(null);
          } else setPasteError(p.error);
        }}
      >
        <p className="text-sm font-medium text-bone">{r.pasteTitle}</p>
        <p className="text-xs text-lichen">{r.pasteHelp}</p>
        <label htmlFor="utxo-paste" className="sr-only">
          {r.pasteLabel}
        </label>
        <textarea
          id="utxo-paste"
          rows={4}
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          spellCheck={false}
          className="field h-auto p-3 font-mono text-xs"
          data-testid="utxo-paste"
        />
        <div>
          <Button type="submit" data-testid="utxo-recompute">
            {r.pasteSubmit}
          </Button>
        </div>
        {pasteError && <p className="text-xs text-ember">{r.pasteInvalid(pasteError)}</p>}
      </form>

      <Inclusion list={list} root={v.latest.exists ? v.latest.utxoSetRoot : null} />
    </section>
  );
}

function Inclusion({ list, root }: { list: PublishedUtxo[] | null; root: string | null }) {
  const [txid, setTxid] = useState("");
  const [vout, setVout] = useState("");
  const [value, setValue] = useState("");
  const [result, setResult] = useState<InclusionResult | "invalid" | "no-list" | null>(null);
  const run = () => {
    if (!list || !root) return setResult("no-list");
    const t = txid.trim().toLowerCase().replace(/^0x/, "");
    if (!/^[0-9a-f]{64}$/.test(t) || !/^\d{1,10}$/.test(vout.trim())) return setResult("invalid");
    const val = value.trim() === "" ? undefined : /^\d{1,16}$/.test(value.trim()) ? BigInt(value.trim()) : null;
    if (val === null) return setResult("invalid");
    setResult(checkInclusion(list, { txid: t, vout: Number(vout.trim()), valueSats: val }, root));
  };
  return (
    <form
      className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-field bg-peat p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run();
      }}
      data-testid="inclusion"
    >
      <p className="text-sm font-medium text-bone">{r.inclusionTitle}</p>
      <p className="text-xs text-lichen">{r.inclusionHelp}</p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_12rem]">
        <input aria-label={r.txid} placeholder={r.txid} value={txid} onChange={(e) => setTxid(e.target.value)} spellCheck={false} autoComplete="off" className={inputClass} data-testid="inclusion-txid" />
        <input aria-label={r.vout} placeholder={r.vout} inputMode="numeric" value={vout} onChange={(e) => setVout(e.target.value)} className={inputClass} data-testid="inclusion-vout" />
        <input aria-label={r.value} placeholder={r.value} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
      </div>
      <div>
        <Button type="submit" data-testid="inclusion-submit">
          {r.inclusionSubmit}
        </Button>
      </div>
      {result && (
        <div className="text-sm" role="status" data-testid="inclusion-result" data-status={typeof result === "string" ? result : result.status === "included" ? (result.provesAgainstChain ? "included" : "included-not-chain") : result.status}>
          {result === "no-list" ? (
            <p className="text-lichen">{r.inclusionNoList}</p>
          ) : result === "invalid" ? (
            <p className="text-ember">{r.inclusionInvalid}</p>
          ) : result.status === "included" ? (
            <>
              <p className={result.provesAgainstChain ? "text-rise" : "text-ember"}>{result.provesAgainstChain ? r.inclusion.included : r.inclusion.includedNotChain}</p>
              <p className="mt-2 text-xs text-lichen">{r.leaf}</p>
              <p className="font-mono text-xs break-all text-bone">{result.leaf}</p>
              <p className="mt-2 text-xs text-lichen">{r.path(result.steps.length)}</p>
              <ol className="font-mono text-xs break-all text-bone">
                {result.steps.map((s, i) => (
                  <li key={i}>
                    {s.side === "left" ? "L" : "R"} {s.hash}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="text-ember">{r.inclusion[result.status]}</p>
          )}
        </div>
      )}
    </form>
  );
}

function History({ v }: { v: ReservesView }) {
  const h = v.history;
  const max = h.reduce((m, a) => (a.totalSats > m ? a.totalSats : m), 0n);
  const W = 640;
  const H = 140;
  const bw = h.length ? Math.max(2, Math.min(28, (W - 8) / h.length - 2)) : 0;
  return (
    <section aria-labelledby="history-title" className="card p-5 md:p-6" data-testid="attestation-history">
      <h2 id="history-title" className="font-display text-2xl text-bone">
        {r.historyTitle}
      </h2>
      <p className="mt-1 text-xs text-lichen">{r.historyNote}</p>
      {v.logsTruncated && <p className="mt-1 text-xs text-lamp">{bridgeCopy.tracker.logsTruncated}</p>}
      {h.length === 0 ? (
        <p className="mt-3 text-sm text-lichen">{r.historyEmpty}</p>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 h-36 w-full" role="img" aria-label={r.historyChart(h.length)} preserveAspectRatio="none">
            <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="var(--seam)" />
            {h.map((a, i) => {
              const bh = max > 0n ? Number((a.totalSats * BigInt(H - 12)) / max) : 0;
              return <rect key={String(a.id)} x={4 + i * (bw + 2)} y={H - bh} width={bw} height={bh} rx="2" fill="var(--gild)" opacity={i === h.length - 1 ? 1 : 0.55} />;
            })}
          </svg>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-xs">
              <thead className="text-lichen">
                <tr>
                  <th className="py-2 pr-3 font-normal">{r.historyCols.id}</th>
                  <th className="py-2 pr-3 font-normal">{r.historyCols.height}</th>
                  <th className="py-2 pr-3 font-normal">{r.historyCols.total}</th>
                  <th className="py-2 pr-3 font-normal">{r.historyCols.root}</th>
                  <th className="py-2 font-normal">{r.historyCols.tx}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-seam">
                {[...h].reverse().map((a) => (
                  <tr key={String(a.id)}>
                    <td className="py-2 pr-3 text-bone tnum">{String(a.id)}</td>
                    <td className="py-2 pr-3 text-bone tnum">{formatInteger(a.btcHeight)}</td>
                    <td className="py-2 pr-3 text-bone tnum">{formatSats(a.totalSats)}</td>
                    <td className="py-2 pr-3 font-mono text-lichen">{shortAddress(a.utxoSetRoot, 10, 6)}</td>
                    <td className="py-2">
                      <ChainTxLink hash={a.tx} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function CustodyCard() {
  return (
    <section aria-labelledby="custody-title" className="card p-5 md:p-6" data-testid="custody-card">
      <h2 id="custody-title" className="font-display text-2xl text-bone">
        {r.custodyTitle}
      </h2>
      {custody.status === "absent" ? (
        <p className="mt-3 text-sm text-lichen">{r.custodyAbsent}</p>
      ) : custody.status === "invalid" ? (
        <Callout tone="danger" className="mt-3">
          {r.custodyInvalid(custody.error)}
        </Callout>
      ) : (
        <>
          <p className="mt-1 text-sm text-lichen">{r.custodyNote}</p>
          <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
            {custody.custody.keys.map((k, i) => (
              <li key={k.xpub} className="rounded-field bg-peat px-3.5 py-2.5 text-xs">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-bone">{r.key(i + 1)}</span>
                  <span className="font-mono text-bone" data-testid="custody-fingerprint">
                    {r.fingerprint} {k.fingerprint}
                  </span>
                </p>
                <p className="mt-1 font-mono break-all text-lichen">{k.xpub}</p>
                <p className="mt-1 text-lichen">
                  {r.role}: {k.role ?? r.roleUnpublished}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-lichen">{r.descriptor}</p>
          <p className="font-mono text-xs break-all text-bone" data-testid="custody-descriptor">
            {custody.custody.descriptor}
          </p>
          {custody.custody.sourceUrl && (
            <p className="mt-2 text-xs text-lichen">
              {r.source}:{" "}
              <a href={custody.custody.sourceUrl} target="_blank" rel="noreferrer noopener" className="break-all text-bone underline decoration-gild underline-offset-2">
                {custody.custody.sourceUrl}
              </a>
              {custody.custody.asOf ? `, ${custody.custody.asOf}` : ""}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Scripts({ v }: { v: ReservesView }) {
  return (
    <section aria-labelledby="scripts-title" className="card p-5 md:p-6" data-testid="reserve-scripts">
      <h2 id="scripts-title" className="font-display text-2xl text-bone">
        {r.scriptsTitle}
      </h2>
      <p className="mt-1 text-sm text-lichen">{r.scriptsNote}</p>
      {v.scripts.length === 0 ? (
        <p className="mt-3 text-sm text-lichen">{r.scriptsEmpty}</p>
      ) : (
        <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2">
          {v.scripts.map((s) => {
            const a = scriptAddress(s.script);
            return (
              <li key={s.scriptKeccak} className="rounded-field bg-peat px-3.5 py-2.5 text-xs">
                <p className="font-mono break-all text-bone">{a ?? s.script}</p>
                <p className="mt-1 font-mono break-all text-lichen">{s.descriptor}</p>
                <div className="mt-1 flex flex-wrap gap-3">
                  <ChainTxLink hash={s.tx} />
                  {a && <ExplorerLinks links={addressLinks(a)} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
