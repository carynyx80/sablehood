"use client";

import { useEffect, useState } from "react";
import { copy } from "@/config";
import { env } from "@/lib/env";
import { Callout } from "../ui/Callout";
import { Skeleton } from "../ui/Skeleton";

type Flat = [string, string][];

function flatten(v: unknown, prefix = "", out: Flat = [], depth = 0): Flat {
  if (v !== null && typeof v === "object" && depth < 4) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) flatten(x, prefix ? `${prefix}.${k}` : k, out, depth + 1);
  } else out.push([prefix, typeof v === "string" ? v : JSON.stringify(v)]);
  return out;
}

/** Renders NEXT_PUBLIC_API_URL/v1/status as received. Values are shown verbatim, never reinterpreted. */
export function ApiStatus() {
  const base = env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  const [state, setState] = useState<{ rows: Flat } | { error: string } | null>(null);
  useEffect(() => {
    if (!base) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    fetch(`${base}/v1/status`, { signal: ctrl.signal, headers: { accept: "application/json" } })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setState({ rows: flatten(await r.json()) });
      })
      .catch((e: unknown) => setState({ error: e instanceof Error ? e.message : String(e) }))
      .finally(() => clearTimeout(t));
    return () => ctrl.abort();
  }, [base]);
  const s = copy.status;
  if (!base) return <Callout tone="info">{s.apiNotConfigured}</Callout>;
  return (
    <section className="card overflow-hidden" aria-labelledby="api-title">
      <div className="border-b border-seam px-5 py-4">
        <h2 id="api-title" className="font-display text-2xl text-bone">
          {s.apiTitle}
        </h2>
        <p className="mt-1 font-mono text-xs text-ash">{s.apiSource(base)}</p>
      </div>
      {state === null ? (
        <div className="p-5">
          <Skeleton className="h-24 w-full" />
        </div>
      ) : "error" in state ? (
        <div className="p-5">
          <Callout tone="danger" title={s.apiUnreachable}>
            {state.error}
          </Callout>
        </div>
      ) : (
        <dl className="divide-y divide-[#ffffff12]">
          {state.rows.map(([k, v]) => (
            <div key={k} className="flex flex-col gap-1 px-5 py-2.5 sm:flex-row sm:justify-between">
              <dt className="font-mono text-xs text-ash">{k}</dt>
              <dd className="font-mono text-xs break-all text-bone">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
