"use client";

import { useEffect, useState } from "react";
import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import type { DualReadResult, ReadSource } from "@/lib/dualRead";
import type { PublicClient } from "viem";
import { formatSats, formatUsd, formatAge } from "@/lib/format";
import { aggregatorAbi, boardInputs, satsPerToken, validRound, type Round } from "@/lib/oracle";
import { Badge } from "../ui/Badge";
import { Skeleton } from "../ui/Skeleton";

interface Row {
  symbol: string;
  name: string;
  usd: Round;
  sats: bigint;
}

/**
 * Stocks priced in sats. Reads verified feeds directly from the chain through two RPCs. When the
 * allowlist or the feeds are not verified, it shows that state, never sample prices.
 */
const inputs = boardInputs(activeChainConfig.id);

export function SatsBoard({ compact = false }: { compact?: boolean }) {
  const ready = inputs.btcFeed !== null && inputs.tokens.length > 0;
  const [state, setState] = useState<DualReadResult<{ rows: Row[]; btc: Round }> | null>(null);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    const readRound = async (client: PublicClient, feed: `0x${string}`, blockNumber: bigint): Promise<Round> => {
      const [r, d] = await Promise.all([
        client.readContract({ address: feed, abi: aggregatorAbi, functionName: "latestRoundData", blockNumber }),
        client.readContract({ address: feed, abi: aggregatorAbi, functionName: "decimals", blockNumber }),
      ]);
      const [roundId, answer, , updatedAt, answeredInRound] = r;
      if (!validRound({ roundId, answer, answeredInRound })) throw new Error("invalid round");
      return { answer, decimals: d, updatedAt: Number(updatedAt) };
    };
    // viem loads only when there is something verified to read.
    void import("@/lib/dualRead").then(({ dualRead, defaultSources }) => dualRead<{ rows: Row[]; btc: Round }, ReadSource & { client: PublicClient }>(async (s, block) => {
      const btc = await readRound(s.client, inputs.btcFeed!, block);
      const rows: Row[] = [];
      for (const t of inputs.tokens) {
        const usd = await readRound(s.client, t.usdFeed.value, block);
        rows.push({ symbol: t.symbol, name: t.name, usd, sats: satsPerToken(usd, btc) });
      }
      return { rows, btc };
    }, defaultSources())).then((r) => live && setState(r));
    return () => {
      live = false;
    };
  }, [ready]);

  if (!ready) {
    return (
      <div className="card p-6" data-testid="sats-board-empty">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-2xl text-bone">{copy.landing.board.emptyTitle}</h3>
          <Badge tone="lamp" dot>
            {copy.badges.unverified}
          </Badge>
        </div>
        <p className="mt-2 max-w-2xl text-lichen">{copy.landing.board.emptyBody}</p>
        {!compact && <p className="type-label mt-3 text-lichen">{copy.landing.board.vItems}</p>}
        <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-3" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-16 items-center justify-between rounded-xl border border-dashed border-seam px-4">
              <span className="h-2 w-14 rounded bg-bone/5" />
              <span className="h-2 w-20 rounded bg-bone/5" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!state) return <Skeleton className="h-48 w-full" />;
  if (state.status === "unavailable" || state.status === "disagree") {
    return (
      <div className="card p-6 text-lichen">
        {state.status === "unavailable" ? copy.scan.sources.unavailable : copy.scan.sources.disagree}
      </div>
    );
  }
  const now = Date.now() / 1000;
  return (
    <div className="card overflow-hidden">
      <ul className="divide-y divide-seam">
        {state.value.rows.map((r) => (
          <li key={r.symbol} className="flex items-center justify-between gap-4 px-5 py-4">
            <div>
              <p className="font-semibold text-bone">{r.symbol}</p>
              <p className="text-xs text-lichen">{r.name}</p>
            </div>
            <div className="text-right tnum">
              <p className="font-semibold text-bone">{formatSats(r.sats)}</p>
              <p className="text-xs text-lichen">
                {formatUsd(r.usd.answer, r.usd.decimals)}, {formatAge(r.usd.updatedAt, now)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
