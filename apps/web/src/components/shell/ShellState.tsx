"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { DualReadResult } from "@/lib/dualRead";

// State the app shell shows on behalf of the page:
// - the dual-RPC read state of every read on screen, summarised in one line in the top bar;
// - whether the page body offers its own "Connect wallet", so the top bar's turns from lime to an outline
//   (one lime action per screen).
// Pages report through the hooks below; outside the app shell the hooks do nothing.

export type ReadReport = { status: DualReadResult<unknown>["status"] | "loading"; block: bigint | null; sources: number };

/** The read state the top bar shows: the worst state on screen, or null when no read is on screen. */
export type ReadSummary =
  | { status: "loading" }
  | { status: "agree"; block: bigint; sources: number }
  | { status: "single" | "disagree" | "unavailable"; block: bigint | null };

interface ShellState {
  reports: ReadonlyMap<string, ReadReport>;
  setReport: (id: string, report: ReadReport | null) => void;
  bodyConnect: number;
  addBodyConnect: () => () => void;
}

const Ctx = createContext<ShellState | null>(null);

export function ShellStateProvider({ children }: { children: ReactNode }) {
  const [reports, setReports] = useState<ReadonlyMap<string, ReadReport>>(() => new Map());
  const [bodyConnect, setBodyConnect] = useState(0);
  const setReport = useCallback((id: string, report: ReadReport | null) => {
    setReports((prev) => {
      const cur = prev.get(id);
      if (report === null ? cur === undefined : cur && cur.status === report.status && cur.block === report.block && cur.sources === report.sources)
        return prev;
      const next = new Map(prev);
      if (report === null) next.delete(id);
      else next.set(id, report);
      return next;
    });
  }, []);
  const addBodyConnect = useCallback(() => {
    setBodyConnect((n) => n + 1);
    return () => setBodyConnect((n) => n - 1);
  }, []);
  const value = useMemo(() => ({ reports, setReport, bodyConnect, addBodyConnect }), [reports, setReport, bodyConnect, addBodyConnect]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function toReport(r: DualReadResult<unknown> | null | undefined): ReadReport {
  if (!r) return { status: "loading", block: null, sources: 0 };
  switch (r.status) {
    case "agree":
      return { status: "agree", block: r.blockNumber, sources: r.sources.length };
    case "single":
      return { status: "single", block: r.blockNumber, sources: r.sources.length };
    case "disagree":
      return { status: "disagree", block: r.blockNumber, sources: r.values.length };
    default:
      return { status: "unavailable", block: null, sources: 0 };
  }
}

/** Reports one dual read to the top bar for as long as the calling component is mounted. */
export function useReportRead(result: DualReadResult<unknown> | null | undefined) {
  const ctx = useContext(Ctx);
  const id = useId();
  const { status, block, sources } = toReport(result);
  const setReport = ctx?.setReport;
  useEffect(() => {
    setReport?.(id, { status, block, sources });
  }, [setReport, id, status, block, sources]);
  useEffect(() => () => setReport?.(id, null), [setReport, id]);
}

const severity: Record<ReadReport["status"], number> = { disagree: 4, unavailable: 3, single: 2, loading: 1, agree: 0 };

export function summarise(reports: Iterable<ReadReport>): ReadSummary | null {
  let worst: ReadReport | null = null;
  let agreeBlock: bigint | null = null;
  let agreeSources = 0;
  for (const r of reports) {
    if (!worst || severity[r.status] > severity[worst.status]) worst = r;
    if (r.status === "agree" && r.block !== null && (agreeBlock === null || r.block > agreeBlock)) {
      agreeBlock = r.block;
      agreeSources = Math.max(agreeSources, r.sources);
    }
  }
  if (!worst) return null;
  if (worst.status === "loading") return { status: "loading" };
  if (worst.status === "agree") return { status: "agree", block: agreeBlock ?? 0n, sources: agreeSources };
  return { status: worst.status, block: worst.block };
}

export function useReadSummary(): ReadSummary | null {
  const ctx = useContext(Ctx);
  const reports = ctx?.reports;
  return useMemo(() => (reports ? summarise(reports.values()) : null), [reports]);
}

/** Marks that the page body offers its own connect action while the caller is mounted. */
export function useBodyConnect(active: boolean) {
  const add = useContext(Ctx)?.addBodyConnect;
  useEffect(() => (active && add ? add() : undefined), [active, add]);
}

export function useHasBodyConnect(): boolean {
  return (useContext(Ctx)?.bodyConnect ?? 0) > 0;
}
