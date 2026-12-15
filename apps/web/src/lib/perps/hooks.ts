"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Abi, type PublicClient } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { perpsCopy } from "@/config";
import { useToast } from "@/components/ui/Toast";
import { canSign as canSignResult, defaultSources, dualRead, type DualReadResult } from "@/lib/dualRead";
import { activeChain } from "@/lib/viemChains";

/** Refresh interval for chain snapshots (ms). */
export const REFRESH_MS = 6_000;

/**
 * A chain snapshot read through both RPCs at the same block (src/lib/dualRead.ts). `key` must be made of
 * strings only. Signing on the screen that uses it is allowed only when `canSign(result)`.
 */
export function useDualRead<T>(
  key: string[],
  read: (client: PublicClient, blockNumber: bigint) => Promise<T>,
  enabled = true,
) {
  return useQuery<DualReadResult<T>>({
    queryKey: ["dual-read", ...key],
    queryFn: () => dualRead((s, b) => read(s.client, b), defaultSources()),
    enabled,
    refetchInterval: REFRESH_MS,
    staleTime: 0,
  });
}

/** Value of a dual read when at least one RPC answered and none disagreed. */
export function valueOf<T>(r: DualReadResult<T> | undefined): T | null {
  if (!r) return null;
  return r.status === "agree" || r.status === "single" ? r.value : null;
}

/** Signing is allowed only when the snapshot was read from two RPCs that agree. */
export function canSign(r: DualReadResult<unknown> | undefined): boolean {
  return !!r && canSignResult(r);
}

export interface TxRequest {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}

/** Short, user-facing reason for a failed write: the custom error name when the contract reverted. */
export function txErrorText(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return perpsCopy.tx.rejected;
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name) return `${name}${revert.data?.args?.length ? `(${revert.data.args.map(String).join(", ")})` : ""}`;
      return revert.shortMessage;
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message.split("\n")[0]! : String(e);
}

/**
 * Sends one contract write from the connected wallet and waits for its receipt. Refuses when the wallet is
 * on another chain. Invalidates every dual read afterwards so the screen shows the new chain state.
 */
export function useTx() {
  const config = useConfig();
  const toast = useToast();
  const qc = useQueryClient();
  const { chainId } = useAccount();
  const [busy, setBusy] = useState<string | null>(null);

  const send = useCallback(
    async (label: string, req: TxRequest): Promise<{ ok: boolean; hash?: `0x${string}` }> => {
      if (chainId !== activeChain.id) {
        toast({ tone: "error", title: perpsCopy.tx.failed, body: perpsCopy.tx.wrongChain(activeChain.name) });
        return { ok: false };
      }
      setBusy(label);
      try {
        const hash = await writeContract(config, { ...req, chainId: activeChain.id } as never);
        toast({ tone: "info", title: perpsCopy.tx.sent, body: label });
        const r = await waitForTransactionReceipt(config, { hash, chainId: activeChain.id });
        await qc.invalidateQueries({ queryKey: ["dual-read"] });
        if (r.status !== "success") {
          toast({ tone: "error", title: perpsCopy.tx.failed, body: label });
          return { ok: false, hash };
        }
        toast({ tone: "success", title: perpsCopy.tx.confirmed, body: label });
        return { ok: true, hash };
      } catch (e) {
        toast({ tone: "error", title: perpsCopy.tx.failed, body: txErrorText(e) });
        return { ok: false };
      } finally {
        setBusy(null);
      }
    },
    [chainId, config, qc, toast],
  );
  return { send, busy };
}
