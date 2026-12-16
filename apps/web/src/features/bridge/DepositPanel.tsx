"use client";

import { useEffect, useMemo, useState } from "react";
import { bridgeCopy, brand } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CopyButton } from "@/components/ui/CopyButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { env } from "@/lib/env";
import { formatBtc, formatSats } from "@/lib/format";
import { DepositRegistryAbi, type BridgeAddresses } from "@/lib/bridge/contracts";
import { activeCustody } from "@/lib/bridge/custody";
import { bitcoinUri, checkDepositAddress } from "@/lib/bridge/deposit";
import { addressLinks } from "@/lib/bridge/explorers";
import type { SignGate } from "@/lib/bridge/hooks";
import { useBridgeWrite } from "@/lib/bridge/hooks";
import { recordMismatch } from "@/lib/bridge/mismatch";
import type { AccountView, BridgeOverview } from "@/lib/bridge/reads";
import { ExplorerLinks, GateNotice, QrCode, TxStatus } from "./parts";

const c = bridgeCopy.deposit;
const custody = activeCustody();

export function DepositPanel({
  addrs,
  overview,
  account,
  gate,
  connected,
  onChanged,
}: {
  addrs: BridgeAddresses;
  overview: BridgeOverview | null;
  account: AccountView | null;
  gate: SignGate;
  connected: boolean;
  onChanged: () => void;
}) {
  const write = useBridgeWrite(onChanged);
  const network = env.NEXT_PUBLIC_BTC_NETWORK;
  const check = useMemo(
    () => (account ? checkDepositAddress(account.depositInfo, custody.status === "published" ? custody.custody : null, network) : null),
    [account, network],
  );

  useEffect(() => {
    if (check?.status === "mismatch")
      recordMismatch({ chainId: env.NEXT_PUBLIC_CHAIN_ID, index: check.index, onChain: check.onChain, derived: check.derived?.scriptHash ?? null, at: new Date().toISOString() });
  }, [check]);

  return (
    <section aria-labelledby="deposit-title" className="card p-5 md:p-6" data-testid="deposit-panel">
      <h2 id="deposit-title" className="font-display text-2xl text-bone">
        {c.title}
      </h2>

      {overview && <Limits o={overview} />}

      <div className="mt-5">
        {!connected ? (
          <p className="text-lichen">{c.connect}</p>
        ) : !check ? (
          <Skeleton className="h-28 w-full" />
        ) : check.status === "not-requested" ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-lichen">{c.requestNote}</p>
            <Button
              variant="primary"
              disabled={!gate.ok || write.busy}
              onClick={() => void write.send({ address: addrs.registry, abi: DepositRegistryAbi, functionName: "requestAddress" })}
              data-testid="request-address"
            >
              {c.request}
            </Button>
            <GateNotice gate={gate} />
            <TxStatus state={write.state} />
          </div>
        ) : check.status === "awaiting-registration" ? (
          <p className="flex items-center gap-2 text-lichen" role="status" data-testid="awaiting-registration">
            <span className="size-2 animate-pulse rounded-full bg-lamp" aria-hidden />
            {c.waiting(check.index)}
          </p>
        ) : check.status === "no-descriptor" ? (
          <Callout tone="warn" title={c.noDescriptorTitle}>
            <span data-testid="no-descriptor">{custody.status === "invalid" ? c.descriptorInvalid(custody.error) : c.noDescriptor}</span>
          </Callout>
        ) : check.status === "mismatch" ? (
          <Callout tone="danger" title={c.mismatchTitle}>
            <p data-testid="address-mismatch">{c.mismatch}</p>
            {check.error && <p className="mt-1 font-mono text-xs">{c.mismatchError(check.error)}</p>}
          </Callout>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[auto_minmax(0,1fr)] md:items-start" data-testid="deposit-address-card">
            <QrCode value={bitcoinUri(check.derived.address)} label={c.qrLabel(check.derived.address)} />
            <div className="min-w-0">
              <Badge tone="frost" dot>
                <span data-testid="address-verified">{c.verified}</span>
              </Badge>
              <p className="mt-3 text-xs text-lichen">{c.addressLabel}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <span className="font-mono text-base break-all text-bone" data-testid="deposit-address">
                  {check.derived.address}
                </span>
                <CopyButton value={check.derived.address} label={c.copyAddress} />
              </p>
              <p className="mt-2 text-sm text-lichen">{c.oneAccount}</p>
              <div className="mt-2">
                <ExplorerLinks links={addressLinks(check.derived.address)} />
              </div>
              <details className="mt-3 text-sm text-lichen">
                <summary className="cursor-pointer">{c.verifiedDetail}</summary>
                <dl className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 font-mono text-xs">
                  <div>
                    <dt className="text-lichen">{c.index}</dt>
                    <dd className="text-bone">{check.index}</dd>
                  </div>
                  <div>
                    <dt className="text-lichen">{c.scriptHash}</dt>
                    <dd className="break-all text-bone">{check.onChain}</dd>
                  </div>
                  <div>
                    <dt className="text-lichen">{c.witnessScript}</dt>
                    <dd className="break-all text-bone">{check.derived.witnessScript}</dd>
                  </div>
                  <div>
                    <dt className="text-lichen">{c.keys}</dt>
                    {check.derived.pubkeys.map((k) => (
                      <dd key={k} className="break-all text-bone">
                        {k}
                      </dd>
                    ))}
                  </div>
                </dl>
              </details>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Limits({ o }: { o: BridgeOverview }) {
  const max = `${formatBtc(o.params.perDepositCapSats, { trim: true })} (${formatSats(o.params.perDepositCapSats)})`;
  return (
    <div className="mt-4 rounded-field bg-peat px-4 py-3" data-testid="deposit-limits">
      <p className="text-sm font-medium text-bone">{c.limitsTitle}</p>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-lichen">
        <li>{brand.audit.reportUrl ? c.cap(max) : c.capUnaudited(max)}</li>
        <li>{c.min(formatSats(o.params.minDepositSats))}</li>
        <li>{c.headroom(formatSats(o.mintHeadroom))}</li>
        <li>{c.confs(o.params.minConf)}</li>
        <li>{c.overCap}</li>
      </ul>
    </div>
  );
}
