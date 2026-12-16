"use client";

// Small pieces shared by the bridge and reserves workspaces: the dual-read state line, the signing gate
// message, transaction status, explorer links and a QR code.
import { useMemo, type ReactNode } from "react";
import { useSwitchChain } from "wagmi";
import { renderSVG } from "uqr";
import { brand, bridgeCopy } from "@/config";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { StatusLine, type StatusTone } from "@/components/ui/StatusLine";
import { useReportRead } from "@/components/shell/ShellState";
import { IconExternal } from "@/components/icons";
import { activeChainConfig } from "@/lib/chains";
import type { DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";
import { activeChain } from "@/lib/viemChains";
import type { SignGate, WriteState } from "@/lib/bridge/hooks";
import type { ExplorerLink } from "@/lib/bridge/explorers";

const c = bridgeCopy;

/** One line saying how the values on screen were read: agreeing RPCs, one RPC, disagreement, nothing. */
export function ReadStateLine({ result, loading, onRefresh, testId }: { result: DualReadResult<unknown> | null; loading: boolean; onRefresh: () => void; testId?: string }) {
  let body: ReactNode;
  let tone: StatusTone = "neutral";
  useReportRead(result);
  if (!result) body = c.read.loading;
  else if (result.status === "agree") {
    tone = "rise";
    body = c.read.agree(formatInteger(result.blockNumber));
  } else if (result.status === "single") {
    tone = "lamp";
    body = c.read.single(formatInteger(result.blockNumber));
  } else if (result.status === "disagree") {
    tone = "ember";
    body = c.read.disagree(formatInteger(result.blockNumber));
  } else {
    tone = "ember";
    body = c.read.unavailable;
  }
  const errors = result && (result.status === "unavailable" ? result.errors : result.status === "single" ? result.failed : []);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid={testId} data-read-status={result?.status ?? "loading"}>
      <StatusLine as="span" tone={tone} className="text-sm text-bone">
        {body}
      </StatusLine>
      <Button size="sm" variant="ghost" onClick={onRefresh} disabled={loading} aria-label={c.read.refresh} className="shrink-0">
        {c.read.refresh}
      </Button>
      {errors && errors.length > 0 && (
        <details className="w-full text-xs text-lichen">
          <summary className="cursor-pointer">{c.read.errors}</summary>
          <ul className="mt-1 font-mono">
            {errors.map((e) => (
              <li key={e.label} className="break-all">
                {e.label}: {e.error}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Why a write is not offered, with a network switch when that is the reason. */
export function GateNotice({ gate }: { gate: SignGate }) {
  const { switchChain, isPending } = useSwitchChain();
  if (gate.ok) return null;
  const msg = gate.reason === "wrong-chain" ? c.gate["wrong-chain"](activeChainConfig.name) : c.gate[gate.reason];
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-lichen" data-testid="sign-gate" data-reason={gate.reason}>
      <span>{msg}</span>
      {gate.reason === "wrong-chain" && (
        <Button size="sm" onClick={() => switchChain({ chainId: activeChain.id })} disabled={isPending}>
          {c.deposit.switchChain}
        </Button>
      )}
    </div>
  );
}

export function chainTxUrl(hash: string): string {
  return `${activeChainConfig.explorer.value.replace(/\/$/, "")}/tx/${hash}`;
}

export function ChainTxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a href={chainTxUrl(hash)} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center gap-1 font-mono text-xs text-bone underline decoration-rule underline-offset-4 hover:decoration-bone sm:min-h-0">
      {label ?? `${hash.slice(0, 10)}…${hash.slice(-6)}`} <IconExternal width={11} height={11} />
    </a>
  );
}

export function TxStatus({ state }: { state: WriteState }) {
  if (state.status === "idle") return null;
  const text =
    state.status === "signing"
      ? c.tx.signing
      : state.status === "pending"
        ? c.tx.pending
        : state.status === "done"
          ? c.tx.done
          : c.tx.failed(state.error);
  const tone = state.status === "failed" ? "text-ember" : state.status === "done" ? "text-rise" : "text-lichen";
  return (
    <p className={`flex flex-wrap items-center gap-2 text-sm ${tone}`} role="status" data-testid="tx-status" data-state={state.status}>
      {text}
      {"hash" in state && state.hash && <ChainTxLink hash={state.hash} label={c.tx.view} />}
    </p>
  );
}

export function ExplorerLinks({ links }: { links: ExplorerLink[] }) {
  if (links.length === 0) return <span className="text-xs text-lichen">{c.explorers.none}</span>;
  return (
    <span className="flex flex-wrap gap-x-3">
      {links.map((l) => (
        <a key={l.href} href={l.href} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center gap-1 text-xs text-bone underline decoration-rule underline-offset-4 hover:decoration-bone sm:min-h-0">
          {c.explorers.open(l.host)} <IconExternal width={11} height={11} />
        </a>
      ))}
    </span>
  );
}

/** QR code rendered locally as SVG (no network). Dark modules on a light quiet zone, which every scanner reads. */
export function QrCode({ value, label, size = 184 }: { value: string; label: string; size?: number }) {
  const svg = useMemo(() => renderSVG(value, { border: 2, whiteColor: brand.theme.bone, blackColor: brand.theme.sable }), [value]);
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-hidden rounded-card bg-bone p-2 [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function Field({ label, value, mono, testId }: { label: ReactNode; value: ReactNode; mono?: boolean; testId?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-field bg-peat px-3.5 py-2.5" data-testid={testId}>
      <dt className="text-xs text-lichen">{label}</dt>
      <dd className={`text-sm text-bone tnum break-words ${mono ? "font-mono break-all" : ""}`}>{value}</dd>
    </div>
  );
}

export function ErrorCallout({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Callout tone="danger" title={title}>
      {children}
    </Callout>
  );
}
