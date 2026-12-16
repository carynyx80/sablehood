"use client";

import Link from "next/link";
import { useMemo } from "react";
import { governCopy, perpsCopy } from "@/config";
import { LinkButton } from "@/components/ui/Button";
import { Figure, SatsFigure } from "@/components/ui/Figure";
import { Panel, Register, RegisterRow } from "@/components/ui/Panel";
import { ContractStub } from "@/components/ui/Provenance";
import { Stepper, type Step, type StepState } from "@/components/ui/Stepper";
import type { Deployment } from "@/lib/deployments";
import { formatBps, formatDuration, formatInteger, formatUsd } from "@/lib/format";
import { callStep, readGovern, type Address, type CallStep } from "@/lib/govern/govern";
import { listingSpec } from "@/lib/perps/listing";
import { useDualRead, valueOf } from "@/lib/perps/hooks";

const c = perpsCopy.trade;
const l = c.listing;
const MARKET = "BTC-USD";

/** Which of the three listing steps is current for a governor call step (DESIGN.md: the current step marked). */
function stepStates(step: CallStep | null): [StepState, StepState, StepState] {
  switch (step) {
    case null:
      return ["pending", "pending", "pending"];
    case "wait":
      return ["done", "current", "pending"];
    case "execute":
      return ["done", "done", "current"];
    case "done":
      return ["done", "done", "done"];
    default:
      return ["current", "pending", "pending"];
  }
}

/**
 * /trade before BTC-USD is listed: the market's spec sheet decoded from the listing call the deploy recorded, and
 * its path to listing with the current step read from the governor. Nothing here is a placeholder: a value the
 * record does not carry is not shown, and the oracle feeds are left out until this build verifies them.
 */
export function ListingState({ deployment }: { deployment: Deployment | null }) {
  const calls = useMemo(() => deployment?.perps?.governorCalls ?? [], [deployment]);
  const spec = useMemo(() => listingSpec(calls, MARKET), [calls]);
  const governor = (deployment?.contracts.SableGovernor?.address ?? null) as Address | null;
  const riskConfig = deployment?.contracts.SableRiskConfig;
  const gov = deployment?.contracts.SableGovernor;

  // Same query as /govern, so the two pages share one cached read.
  const read = useDualRead(["govern", governor ?? "", String(calls.length)], (cl, b) => readGovern(cl, governor!, calls, b), !!governor && calls.length > 0);
  const snap = valueOf(read.data);
  const status = snap && spec ? snap.calls.find((x) => x.call.data === spec.call.data) ?? null : null;
  const step = status && snap ? callStep(status, snap.blockTimestamp) : null;
  const [s1, s2, s3] = stepStates(step);
  const steps: Step[] = [
    { key: "proposal", label: l.steps.proposal, state: s1, detail: l.steps.proposalDetail },
    { key: "timelock", label: l.steps.timelock, state: s2, detail: l.steps.timelockDetail },
    { key: "listed", label: l.steps.listed, state: s3, detail: l.steps.listedDetail },
  ];
  const now =
    step === null
      ? governor && read.isLoading
        ? l.now.loading
        : governor && read.data && !snap
          ? l.now.unavailable
          : null
      : step === "wait" && status?.proposal
        ? l.now.wait(governCopy.utc(new Date(Number(status.proposal.eta) * 1000)))
        : l.now[step === "wait" ? "queue" : step];

  return (
    <section aria-labelledby="trade-no-market-title" className="flex flex-col gap-6" data-testid="trade-no-market">
      <div className="max-w-[60ch]">
        <h2 id="trade-no-market-title" className="type-h2 text-bone">
          {c.noMarkets}
        </h2>
        <p className="type-body mt-2 text-lichen">{c.noMarketsBody}</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-12 [&>*]:min-w-0">
        <Panel
          className="lg:col-span-7"
          title={l.specTitle}
          testId="trade-spec"
          stub={
            riskConfig ? (
              <span className="inline-flex flex-wrap items-baseline gap-x-2">
                <span className="font-sans text-[0.8125rem] [font-stretch:100%]">{l.specStub}</span>
                <ContractStub name={l.specContract} address={riskConfig.address} block={riskConfig.block ?? null} />
              </span>
            ) : undefined
          }
        >
          <Register>
            <RegisterRow label={l.market}>
              <Figure className="text-bone">{MARKET}</Figure>
            </RegisterRow>
            <RegisterRow label={l.kind}>
              <span className="type-small text-bone">{l.kindInverse}</span>
            </RegisterRow>
            <RegisterRow label={l.margin}>
              <span className="type-small text-bone">{l.marginValue}</span>
            </RegisterRow>
            <RegisterRow label={l.orders}>
              <span className="type-small text-bone">{l.ordersValue}</span>
            </RegisterRow>
            {spec && (
              <>
                <RegisterRow label={l.maxLeverage} testId="spec-leverage">
                  <Figure className="text-bone">{`${formatInteger(spec.maxLeverageX)}×`}</Figure>
                </RegisterRow>
                <RegisterRow label={l.fee}>
                  <Figure className="text-bone">{formatBps(spec.feeBps)}</Figure>
                </RegisterRow>
                <RegisterRow label={l.maintenance}>
                  <Figure className="text-bone">{formatBps(spec.mmrBps)}</Figure>
                </RegisterRow>
                <RegisterRow label={l.oiCap}>
                  <Figure className="text-bone">{formatUsd(spec.oiCapLong < spec.oiCapShort ? spec.oiCapLong : spec.oiCapShort, 18)}</Figure>
                </RegisterRow>
                <RegisterRow label={l.minSize}>
                  <Figure className="text-bone">{formatUsd(spec.minSize, 18)}</Figure>
                </RegisterRow>
                <RegisterRow label={l.perBlockCap}>
                  <SatsFigure sats={spec.perBlockNotionalCapSats} />
                </RegisterRow>
                <RegisterRow label={l.heartbeat}>
                  <Figure className="text-bone">{formatDuration(Number(spec.heartbeatSec))}</Figure>
                </RegisterRow>
              </>
            )}
            <RegisterRow label={l.status}>
              <span className="type-small text-bone">{l.statusValue}</span>
            </RegisterRow>
          </Register>
          <p className="type-small mt-4 text-lichen">{l.feeds}</p>
        </Panel>

        <Panel
          className="lg:col-span-5"
          title={l.pathTitle}
          testId="trade-listing-path"
          stub={
            gov ? (
              <span className="inline-flex flex-wrap items-baseline gap-x-2">
                <span className="font-sans text-[0.8125rem] [font-stretch:100%]">{l.pathStub}</span>
                <ContractStub name={l.pathContract} address={gov.address} block={gov.block ?? null} />
              </span>
            ) : undefined
          }
        >
          <Stepper steps={steps} label={l.pathTitle} />
          {now && (
            <p className="type-small mt-5 border-t border-seam pt-4 text-bone" data-testid="trade-listing-now" data-step={step ?? "unknown"}>
              {now}
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <LinkButton href="/pool" size="sm">
              {c.noMarketsPool}
            </LinkButton>
            <Link href="/govern" className="u-draw type-small text-bone">
              {l.follow}
            </Link>
          </div>
        </Panel>
      </div>
    </section>
  );
}
