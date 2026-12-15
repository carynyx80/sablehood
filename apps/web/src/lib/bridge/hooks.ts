"use client";

// React glue: polling dual reads, and writes that wait for their receipt. A write is offered only when
// the read it depends on came back "agree" from both RPCs (canSign) and the wallet is on the active chain.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import type { Abi } from "viem";
import { canSign, defaultSources, type DualReadResult } from "@/lib/dualRead";
import { activeChain } from "@/lib/viemChains";
import type { Source } from "./reads";

let shared: Source[] | null = null;
/** The configured RPCs as dual-read sources (created once per page). */
export function bridgeSources(): Source[] {
  shared ??= defaultSources();
  return shared;
}

export interface Polled<T> {
  result: DualReadResult<T> | null;
  loading: boolean;
  /** wall-clock ms of the last finished read */
  at: number | null;
  refresh: () => void;
}

/** Runs `read` now, whenever `key` changes, every `intervalMs`, and on refresh(). Null key = idle. */
export function usePolledDualRead<T>(key: string | null, read: () => Promise<DualReadResult<T>>, intervalMs = 12_000): Polled<T> {
  const [state, setState] = useState<{ key: string | null; result: DualReadResult<T> | null; at: number | null }>({ key: null, result: null, at: null });
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      setLoading(true);
      const result = await readRef.current().catch((e: unknown) => ({ status: "unavailable" as const, errors: [{ label: "read", error: e instanceof Error ? e.message : String(e) }] }));
      if (!live) return;
      setState({ key, result, at: Date.now() });
      setLoading(false);
      timer = setTimeout(run, intervalMs);
    };
    void run();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [key, intervalMs, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const current = state.key === key ? state : { result: null, at: null };
  return { result: current.result, loading, at: current.at, refresh };
}

export type WriteState =
  | { status: "idle" }
  | { status: "signing" }
  | { status: "pending"; hash: `0x${string}` }
  | { status: "done"; hash: `0x${string}` }
  | { status: "failed"; error: string; hash?: `0x${string}` };

export interface WriteRequest {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}

const short = (e: unknown) => {
  const m = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  return m.split("\n")[0]!;
};

/** One contract write: simulate, sign in the wallet, wait for the receipt. */
export function useBridgeWrite(onDone?: () => void) {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: activeChain.id });
  const { writeContractAsync } = useWriteContract();
  const [state, setState] = useState<WriteState>({ status: "idle" });
  const send = useCallback(
    async (req: WriteRequest) => {
      if (!client || !address) return;
      setState({ status: "signing" });
      try {
        await client.simulateContract({ ...req, account: address } as never);
        const hash = await writeContractAsync({ ...req, chainId: activeChain.id } as never);
        setState({ status: "pending", hash });
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          setState({ status: "failed", error: "reverted", hash });
          return;
        }
        setState({ status: "done", hash });
        onDone?.();
      } catch (e) {
        setState({ status: "failed", error: short(e) });
      }
    },
    [client, address, writeContractAsync, onDone],
  );
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, send, reset, busy: state.status === "signing" || state.status === "pending" };
}

export type SignGate = { ok: true } | { ok: false; reason: "no-wallet" | "wrong-chain" | "reads-disagree" | "reads-single" | "reads-unavailable" | "loading" };

/** Whether a write may be offered: wallet connected, on the active chain, and the dual read agreed. */
export function useSignGate(read: DualReadResult<unknown> | null): SignGate {
  const { isConnected, chainId } = useAccount();
  if (!isConnected) return { ok: false, reason: "no-wallet" };
  if (chainId !== activeChain.id) return { ok: false, reason: "wrong-chain" };
  if (!read) return { ok: false, reason: "loading" };
  if (canSign(read)) return { ok: true };
  return { ok: false, reason: read.status === "disagree" ? "reads-disagree" : read.status === "single" ? "reads-single" : "reads-unavailable" };
}
