"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { copy, statusCopy } from "@/config";
import { apiGet, type ApiResult } from "@/lib/bridge/api";
import { clearMismatch, readMismatch, type MismatchReport } from "@/lib/bridge/mismatch";
import { formatSats } from "@/lib/format";
import { HEARTBEAT_STALE_SEC, bridgeTone, statusSchema, type StatusBody } from "@/lib/statusApi";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Skeleton } from "../ui/Skeleton";

const s = statusCopy;

/**
 * GET NEXT_PUBLIC_API_URL/v1/status (apps/api), shown section by section. Every failure is its own
 * state: not configured, unreachable, an HTTP error (rate limiting called out), or an unexpected shape.
 */
export function ApiStatus() {
  const [state, setState] = useState<ApiResult<StatusBody> | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setState(null);
    void apiGet("/v1/status", statusSchema, { signal: ctrl.signal }).then((r) => {
      if (!ctrl.signal.aborted) setState(r);
    });
    return () => ctrl.abort();
  }, [tick]);
  const again = useCallback(() => setTick((t) => t + 1), []);

  return (
    <>
      <MismatchNotice />
      {state?.status === "not-configured" ? (
        <Callout tone="info">
          <span data-testid="api-status" data-state="not-configured">
            {s.states["not-configured"]}
          </span>
        </Callout>
      ) : (
        <section className="card overflow-hidden" aria-labelledby="api-title" data-testid="api-status" data-state={state?.status ?? "loading"}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-seam px-5 py-4">
            <div>
              <h2 id="api-title" className="font-display text-2xl text-bone">
                {copy.status.apiTitle}
              </h2>
              {state?.status === "ok" && <p className="mt-1 font-mono text-xs text-lichen">{copy.status.apiSource(state.base)}</p>}
            </div>
            <div className="flex items-center gap-2">
              {state?.status === "ok" && (
                <Badge tone={state.data.ok ? "rise" : "lamp"} dot>
                  {state.data.ok ? s.overall.ok : s.overall.degraded}
                </Badge>
              )}
              <Button size="sm" variant="ghost" onClick={again} disabled={state === null}>
                {copy.status.check}
              </Button>
            </div>
          </div>
          {state === null ? (
            <div className="p-5">
              <Skeleton className="h-24 w-full" />
            </div>
          ) : state.status !== "ok" ? (
            <div className="p-5">
              <Callout tone="danger" title={copy.status.apiUnreachable}>
                {state.status === "unreachable"
                  ? s.states.unreachable(state.error)
                  : state.status === "bad-shape"
                    ? s.states["bad-shape"](state.error)
                    : state.status === "http-error" && state.httpStatus === 429
                      ? s.states.rateLimited(state.retryAfterSec)
                      : state.status === "http-error"
                        ? s.states["http-error"](state.httpStatus, state.code)
                        : null}
              </Callout>
            </div>
          ) : (
            <Body b={state.data} />
          )}
        </section>
      )}
    </>
  );
}

function Row({ k, sub, children, tone }: { k: string; sub?: string; children: ReactNode; tone?: "rise" | "lamp" | "ember" | "neutral" }) {
  return (
    <div className="flex flex-col gap-1 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <dt className="min-w-0 text-sm text-bone">
        {k}
        {sub && <span className="block font-mono text-xs break-all text-lichen">{sub}</span>}
      </dt>
      <dd className="flex flex-wrap items-center gap-2 text-sm break-all text-lichen tnum">
        {tone && <span className={`size-2 rounded-full ${tone === "rise" ? "bg-rise" : tone === "lamp" ? "bg-lamp" : tone === "ember" ? "bg-ember" : "bg-lichen"}`} aria-hidden />}
        {children}
      </dd>
    </div>
  );
}

function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId}>
      <h3 className="type-label px-5 pt-4 text-lichen">{title}</h3>
      <dl className="divide-y divide-seam">{children}</dl>
    </div>
  );
}

const yn = (v: boolean | null) => (v === null ? s.bridge.unknown : v ? s.bridge.yes : s.bridge.no);

function Body({ b }: { b: StatusBody }) {
  const tone = bridgeTone(b.bridge);
  return (
    <div className="pb-3">
      <p className="px-5 pt-3 text-xs text-lichen">{s.checkedAt(b.at)}</p>
      <Section title={s.sections.contracts}>
        <Row k={`chain ${b.chainId}`} tone={b.contracts === "deployed" ? "rise" : "lamp"}>
          {b.contracts === "deployed" ? s.deployed : s.notDeployed}
        </Row>
      </Section>
      <Section title={s.sections.rpc}>
        {"error" in b.rpc ? (
          <Row k="rpc" tone="lamp">
            {s.notConfigured}
          </Row>
        ) : (
          b.rpc.map((p) => (
            <Row key={p.name} k={p.name} sub={p.host} tone={p.ok ? "rise" : "ember"}>
              {p.ok ? `${s.block(p.blockNumber ?? "?")}, ${s.latency(p.latencyMs)}` : `${s.down}: ${p.error ?? ""}`}
            </Row>
          ))
        )}
      </Section>
      <Section title={s.sections.bitcoin} testId="status-bitcoin">
        {(["core", "second"] as const).map((k) => {
          const x = b.bitcoin[k];
          return (
            <Row key={k} k={k} tone={x.ok ? "rise" : x.error === "not-configured" ? "lamp" : "ember"}>
              {x.ok ? `${s.height(x.height ?? 0)}, ${s.latency(x.latencyMs ?? 0)}` : x.error === "not-configured" ? s.notConfigured : `${s.down}: ${x.error ?? ""}`}
            </Row>
          );
        })}
        <Row k="agree" tone={b.bitcoin.agree === null ? "lamp" : b.bitcoin.agree ? "rise" : "ember"}>
          {b.bitcoin.agree === null ? s.agreeUnknown : b.bitcoin.agree ? s.agree : s.disagree}
        </Row>
      </Section>
      <Section title={s.sections.db}>
        <Row k="db" tone={b.db.ok ? "rise" : b.db.error === "not-configured" ? "lamp" : "ember"}>
          {b.db.ok ? s.latency(b.db.latencyMs ?? 0) : b.db.error === "not-configured" ? s.notConfigured : `${s.down}: ${b.db.error ?? ""}`}
        </Row>
      </Section>
      <Section title={s.sections.services}>
        {"error" in b.services ? (
          <Row k="services" tone="lamp">
            {b.services.error === "not-configured" ? s.notConfigured : b.services.error}
          </Row>
        ) : (
          b.services.map((x) => (
            <Row key={x.service} k={x.service} tone={x.ageSec > HEARTBEAT_STALE_SEC ? "ember" : "rise"}>
              {x.ageSec > HEARTBEAT_STALE_SEC ? s.stale(x.ageSec) : s.fresh(x.ageSec)}
            </Row>
          ))
        )}
      </Section>
      {b.balances.length > 0 && (
        <Section title={s.sections.balances}>
          {b.balances.map((x) => (
            <Row key={`${x.service}:${x.address}`} k={x.service} sub={x.address} tone={x.balanceWei ? "neutral" : "ember"}>
              {x.balanceWei ? s.wei(x.balanceWei) : `${s.down}: ${x.error ?? ""}`}
            </Row>
          ))}
        </Section>
      )}
      <Section title={s.sections.bridge} testId="status-bridge">
        {b.bridge === null ? (
          <Row k="bridge" tone="lamp">
            {s.notDeployed}
          </Row>
        ) : "error" in b.bridge ? (
          <Row k="bridge" tone="lamp">
            {b.bridge.error}
          </Row>
        ) : (
          <div data-testid="status-bridge-health" data-tone={tone}>
            <Row k={s.bridge.reserveHealthy} tone={b.bridge.reserveHealthy ? "rise" : "ember"}>
              {yn(b.bridge.reserveHealthy)}
            </Row>
            <Row k={s.bridge.anyOverdue} tone={b.bridge.anyOverdue ? "ember" : "rise"}>
              {yn(b.bridge.anyOverdue)}
            </Row>
            {b.bridge.overdueCount !== null && <Row k={s.bridge.overdueCount}>{String(b.bridge.overdueCount)}</Row>}
            <Row k={s.bridge.paused} tone={b.bridge.paused ? "lamp" : "rise"}>
              {yn(b.bridge.paused)}
            </Row>
            <Row k={s.bridge.mintHeadroom}>{formatSats(BigInt(b.bridge.mintHeadroomSats))}</Row>
          </div>
        )}
      </Section>
    </div>
  );
}

/** A deposit-address mismatch this browser saw on /bridge (kept locally; nothing is sent). */
function MismatchNotice() {
  const [m, setM] = useState<MismatchReport | null>(null);
  useEffect(() => setM(readMismatch()), []);
  if (!m) return null;
  return (
    <Callout tone="danger" title={s.mismatchTitle}>
      <p data-testid="status-mismatch">{s.mismatch(m.index)}</p>
      <Button
        size="sm"
        className="mt-2"
        onClick={() => {
          clearMismatch();
          setM(null);
        }}
      >
        {s.mismatchClear}
      </Button>
    </Callout>
  );
}
