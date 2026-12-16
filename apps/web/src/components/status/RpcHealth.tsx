"use client";

import { useCallback, useEffect, useState } from "react";
import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { rpcEndpoints } from "@/lib/env";
import { formatAge, formatInteger } from "@/lib/format";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { StatusLine } from "../ui/StatusLine";
import { Skeleton } from "../ui/Skeleton";

interface Probe {
  label: string;
  url: string;
  origin: "env" | "config";
  ok: boolean;
  chainId?: number;
  head?: bigint;
  timestamp?: number;
  latencyMs?: number;
  error?: string;
}

async function rpc(url: string, method: string, params: unknown[] = [], signal?: AbortSignal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

async function probe(e: ReturnType<typeof rpcEndpoints>[number]): Promise<Probe> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  const t0 = performance.now();
  try {
    const chainHex = (await rpc(e.url, "eth_chainId", [], ctrl.signal)) as string;
    const latencyMs = Math.round(performance.now() - t0);
    const block = (await rpc(e.url, "eth_getBlockByNumber", ["latest", false], ctrl.signal)) as { number: string; timestamp: string };
    return {
      ...e,
      ok: true,
      chainId: Number(chainHex),
      head: BigInt(block.number),
      timestamp: Number(block.timestamp),
      latencyMs,
    };
  } catch (err) {
    return { ...e, ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** Direct health checks of the configured RPC endpoints, from the browser. */
export function RpcHealth() {
  const [probes, setProbes] = useState<Probe[] | null>(null);
  const run = useCallback(async () => {
    setProbes(null);
    setProbes(await Promise.all(rpcEndpoints().map(probe)));
  }, []);
  useEffect(() => {
    void run();
  }, [run]);
  const s = copy.status;
  const now = Date.now() / 1000;
  return (
    <section className="card overflow-hidden" aria-labelledby="rpc-title" data-testid="rpc-health">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-seam px-5 py-4">
        <h2 id="rpc-title" className="font-display text-2xl text-bone">
          {s.rpcTitle}
        </h2>
        <Button size="sm" onClick={run} disabled={probes === null}>
          {s.check}
        </Button>
      </div>
      {rpcEndpoints().length < 2 && (
        <div className="px-5 pt-4">
          <StatusLine tone="lamp" className="text-sm text-bone" data-testid="rpc-one-only">
            {s.rpcOneOnly}
          </StatusLine>
        </div>
      )}
      <ul className="divide-y divide-seam" aria-busy={probes === null}>
        {(probes ?? rpcEndpoints().map((e) => ({ ...e, ok: false, pending: true }) as Probe & { pending?: boolean })).map((p) => (
          <li key={p.url} className="grid gap-3 px-5 py-4 md:grid-cols-[1.4fr_repeat(4,1fr)] md:items-center">
            <div className="min-w-0">
              <p className="text-sm text-bone">{p.label}</p>
              <p className="truncate font-mono text-xs text-lichen" title={p.url}>
                {p.url}
              </p>
              <p className="mt-1 text-xs text-lichen">{p.origin === "env" ? s.rpcFromEnv : s.rpcFromConfig}</p>
            </div>
            {probes === null ? (
              <Skeleton className="h-5 w-40 md:col-span-4" />
            ) : !p.ok ? (
              <div className="md:col-span-4">
                <Badge tone="ember" dot>
                  {s.rpcDown}
                </Badge>
                <p className="mt-1 text-xs break-all text-lichen">{p.error}</p>
              </div>
            ) : (
              <>
                <Cell k={s.rpc.chainId}>
                  {p.chainId === activeChainConfig.id ? (
                    <span className="text-bone">{p.chainId}</span>
                  ) : (
                    <span className="text-ember">{s.rpcChainMismatch(p.chainId!, activeChainConfig.id)}</span>
                  )}
                </Cell>
                <Cell k={s.rpc.head}>{formatInteger(p.head!)}</Cell>
                <Cell k={s.rpc.age}>{formatAge(p.timestamp!, now)}</Cell>
                <Cell k={s.rpc.latency}>{p.latencyMs} ms</Cell>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Cell({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2 text-sm md:block">
      <p className="text-xs text-lichen">{k}</p>
      <p className="text-bone tnum">{children}</p>
    </div>
  );
}
