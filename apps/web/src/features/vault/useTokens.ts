"use client";

import { useEffect, useState } from "react";
import type { Address } from "viem";
import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { readTokenMeta, type TokenMeta } from "@/lib/vault/tokens";
import { useSources } from "./hooks";

/** Symbol and decimals for each token, read from the token contracts. Display only. */
export function useTokenMeta(tokens: readonly Address[]): Record<string, TokenMeta> {
  const sources = useSources();
  const [meta, setMeta] = useState<Record<string, TokenMeta>>({});
  const key = tokens.map((t) => t.toLowerCase()).join(",");
  useEffect(() => {
    let live = true;
    const want = key ? key.split(",") : [];
    const missing = want.filter((t) => !meta[t]);
    if (missing.length === 0) return;
    void Promise.all(
      missing.map((t) => readTokenMeta(sources[0]!.client, activeChainConfig.id, t as Address, copy.portfolio.native).catch(() => null)),
    ).then((rows) => {
      if (!live) return;
      setMeta((m) => {
        const next = { ...m };
        rows.forEach((r) => {
          if (r) next[r.address.toLowerCase()] = r;
        });
        return next;
      });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sources]);
  return meta;
}
