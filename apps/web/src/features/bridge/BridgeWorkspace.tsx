"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { bridgeCopy, copy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { Skeleton } from "@/components/ui/Skeleton";
import { cx } from "@/components/ui/cx";
import type { Deployment } from "@/lib/deployments";
import type { DualReadResult } from "@/lib/dualRead";
import { apiGet, depositsSchema, type ApiResult, type DepositsResponse } from "@/lib/bridge/api";
import { bridgeAddresses } from "@/lib/bridge/contracts";
import { bridgeSources, usePolledDualRead, useSignGate } from "@/lib/bridge/hooks";
import { dualAccount, dualOverview } from "@/lib/bridge/reads";
import { DepositPanel } from "./DepositPanel";
import { DepositTracker } from "./DepositTracker";
import { OverviewPanel } from "./OverviewPanel";
import { ReadStateLine } from "./parts";
import { WithdrawPanel } from "./WithdrawPanel";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const BRIDGE_CONTRACTS = ["BtcHeaderRelay", "DepositRegistry", "SableBridge", "SableSats", "ReserveLedger"];

export interface BridgeWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/** Usable value of a dual read: agreeing reads, or a single source (shown, but never signed on). */
export function readValue<T>(r: DualReadResult<T> | null): T | null {
  return r && (r.status === "agree" || r.status === "single") ? r.value : null;
}

/** The less trustworthy of two reads, for the signing gate. */
function worst(a: DualReadResult<unknown> | null, b: DualReadResult<unknown> | null): DualReadResult<unknown> | null {
  if (!a || !b) return null;
  const rank = { agree: 0, single: 1, disagree: 2, unavailable: 3 } as const;
  return rank[a.status] >= rank[b.status] ? a : b;
}

type Tab = "deposit" | "withdraw";

/** Stage-2 bridge (section 6.5): deposit address, confirmations and minting; withdrawals and payouts. */
export function BridgeWorkspace({ deployment }: BridgeWorkspaceProps) {
  const addrs = bridgeAddresses(deployment);
  if (!addrs) return <NotDeployed contracts={BRIDGE_CONTRACTS} />;
  return <Live addrs={addrs} />;
}

function Live({ addrs }: { addrs: NonNullable<ReturnType<typeof bridgeAddresses>> }) {
  const { address, isConnected } = useAccount();
  const [tab, setTab] = useState<Tab>("deposit");
  const overview = usePolledDualRead("overview", () => dualOverview(bridgeSources(), addrs), 12_000);
  const account = usePolledDualRead(address ? `account:${address}` : null, () => dualAccount(bridgeSources(), addrs, address!), 5_000);
  const gate = useSignGate(worst(overview.result, account.result));
  const [api, setApi] = useState<ApiResult<DepositsResponse> | null>(null);

  useEffect(() => {
    if (!address) return;
    let live = true;
    const ctrl = new AbortController();
    const run = () =>
      void apiGet(`/v1/bridge/deposits/${address}`, depositsSchema, { signal: ctrl.signal }).then((r) => {
        if (live) setApi(r);
      });
    run();
    const t = setInterval(run, 20_000);
    return () => {
      live = false;
      ctrl.abort();
      clearInterval(t);
    };
  }, [address]);

  const o = readValue(overview.result);
  const acct = address ? readValue(account.result) : null;
  const refresh = () => {
    overview.refresh();
    account.refresh();
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6" data-testid="bridge-workspace">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ReadStateLine result={overview.result} loading={overview.loading} onRefresh={refresh} testId="bridge-read-state" />
        <Badge tone="ember" dot>
          <span data-testid="bridge-custodial">{copy.badges.custodialBridge}</span>
        </Badge>
      </div>

      {o ? <OverviewPanel o={o} /> : <Skeleton className="h-64 w-full" />}

      <div role="tablist" aria-label={bridgeCopy.tabs.label} className="flex gap-2">
        {(["deposit", "withdraw"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            id={`tab-${k}`}
            aria-selected={tab === k}
            aria-controls={`panel-${k}`}
            onClick={() => setTab(k)}
            className={cx("min-h-11 rounded-field px-5 text-sm font-semibold transition-colors", tab === k ? "border border-bone bg-peat text-bone" : "border border-seam bg-moss text-lichen hover:border-rule hover:text-bone")}
            data-testid={`tab-${k}`}
          >
            {bridgeCopy.tabs[k]}
          </button>
        ))}
      </div>

      {tab === "deposit" ? (
        <div role="tabpanel" id="panel-deposit" aria-labelledby="tab-deposit" className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <DepositPanel addrs={addrs} overview={o} account={acct} gate={gate} connected={isConnected} onChanged={refresh} />
          {acct && o && <DepositTracker addrs={addrs} account={acct} bestHeight={o.bestHeight} minConf={o.params.minConf} gate={gate} api={api} onChanged={refresh} />}
        </div>
      ) : (
        <div role="tabpanel" id="panel-withdraw" aria-labelledby="tab-withdraw">
          {o ? <WithdrawPanel addrs={addrs} overview={o} account={acct} gate={gate} connected={isConnected} onChanged={refresh} /> : <Skeleton className="h-64 w-full" />}
        </div>
      )}
    </div>
  );
}
