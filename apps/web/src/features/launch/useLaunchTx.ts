"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Abi, TransactionReceipt } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { perpsCopy } from "@/config";
import { useToast } from "@/components/ui/Toast";
import { txErrorText } from "@/lib/perps/hooks";
import { activeChain } from "@/lib/viemChains";

export interface LaunchTxRequest {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}

export type LaunchTxResult = { ok: true; receipt: TransactionReceipt } | { ok: false; receipt?: TransactionReceipt };

/**
 * One contract write from the connected wallet (with an optional native value), waiting for the receipt so the
 * caller can read its logs. Refuses on the wrong chain; refreshes every dual read afterwards.
 */
export function useLaunchTx() {
  const config = useConfig();
  const toast = useToast();
  const qc = useQueryClient();
  const { chainId } = useAccount();
  const [busy, setBusy] = useState<string | null>(null);

  const send = useCallback(
    async (label: string, req: LaunchTxRequest): Promise<LaunchTxResult> => {
      if (chainId !== activeChain.id) {
        toast({ tone: "error", title: perpsCopy.tx.failed, body: perpsCopy.tx.wrongChain(activeChain.name) });
        return { ok: false };
      }
      setBusy(label);
      try {
        const hash = await writeContract(config, { ...req, chainId: activeChain.id } as never);
        toast({ tone: "info", title: perpsCopy.tx.sent, body: label });
        const receipt = await waitForTransactionReceipt(config, { hash, chainId: activeChain.id });
        await qc.invalidateQueries({ queryKey: ["dual-read"] });
        if (receipt.status !== "success") {
          toast({ tone: "error", title: perpsCopy.tx.failed, body: label });
          return { ok: false, receipt };
        }
        toast({ tone: "success", title: perpsCopy.tx.confirmed, body: label });
        return { ok: true, receipt };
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
