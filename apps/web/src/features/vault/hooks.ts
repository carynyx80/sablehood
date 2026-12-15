"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useWalletClient } from "wagmi";
import { vaultCopy } from "@/config";
import { useSound } from "@/components/providers/SoundProvider";
import { useToast } from "@/components/ui/Toast";
import type { Step } from "@/components/ui/Stepper";
import { defaultSources, dualRead, type DualReadResult } from "@/lib/dualRead";
import { activeChain } from "@/lib/viemChains";
import { DigestCheckError } from "@/lib/vault/digests";
import { isUserRejection, revertName, shortError } from "@/lib/vault/errors";
import { readVaultSnapshot, type VaultSnapshot } from "@/lib/vault/state";

const c = vaultCopy;

/** The two configured RPC sources, created once per page. */
export function useSources() {
  return useMemo(() => defaultSources(), []);
}

export interface SnapshotState {
  result: DualReadResult<VaultSnapshot> | null;
  readAtMs: number;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Dual read of the account's vault state, refreshed every 12 s and after every transaction. */
export function useVaultSnapshot(vault: Address, account: Address | undefined): SnapshotState {
  const sources = useSources();
  const [result, setResult] = useState<DualReadResult<VaultSnapshot> | null>(null);
  const [readAtMs, setReadAtMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const gen = useRef(0);

  const refresh = useCallback(async () => {
    if (!account) return;
    const mine = ++gen.current;
    setLoading(true);
    const r = await dualRead((s, block) => readVaultSnapshot(s.client, vault, account, block), sources);
    if (mine !== gen.current) return;
    setResult(r);
    setReadAtMs(Date.now());
    setLoading(false);
  }, [account, sources, vault]);

  useEffect(() => {
    setResult(null);
    if (!account) return;
    void refresh();
    const t = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(t);
  }, [account, refresh]);

  return { result, readAtMs, loading, refresh };
}

/** Wall clock that ticks once a second, for countdowns. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export type TxKind = keyof typeof vaultCopy.tx.done;

export interface PreparedTx {
  to: Address;
  data: Hex;
  value?: bigint;
  /** Called with the hash once the wallet has broadcast the transaction. */
  afterSend?: (hash: Hex) => void | Promise<void>;
}

export interface TxSpec {
  kind: TxKind;
  /** True when a one-time key signs as part of preparing. */
  keyed: boolean;
  /** Builds the call. `signing()` marks the moment the one-time key is used. */
  prepare: (signing: () => void) => Promise<PreparedTx>;
  onConfirmed?: () => void | Promise<void>;
}

type Phase = "preparing" | "signing" | "wallet" | "pending" | "confirmed";

/** Runs one vault transaction: digest check and signing, simulation, wallet, receipt. */
export function useTxFlow(refresh: () => Promise<void>) {
  const sources = useSources();
  const { address } = useAccount();
  const { data: wallet } = useWalletClient({ chainId: activeChain.id });
  const toast = useToast();
  const burn = useSound("burn");
  const confirm = useSound("confirm");
  const [phase, setPhase] = useState<Phase | null>(null);
  const [failedAt, setFailedAt] = useState<Phase | null>(null);
  const [keyed, setKeyed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (spec: TxSpec): Promise<boolean> => {
      if (!wallet || !address) return false;
      setBusy(true);
      setError(null);
      setFailedAt(null);
      setKeyed(spec.keyed);
      let at: Phase = "preparing";
      const go = (p: Phase) => {
        at = p;
        setPhase(p);
      };
      go("preparing");
      try {
        const tx = await spec.prepare(() => go("signing"));
        const client = sources[0]!.client;
        // Simulate first so a refusal is shown with the vault's own error name.
        await client.call({ account: address, to: tx.to, data: tx.data, value: tx.value ?? 0n });
        go("wallet");
        const hash = await wallet.sendTransaction({ account: address, chain: activeChain, to: tx.to, data: tx.data, value: tx.value ?? 0n });
        await tx.afterSend?.(hash);
        go("pending");
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error(c.tx.failed);
        go("confirmed");
        if (spec.keyed) burn();
        confirm({ index: 0 });
        toast({ tone: "success", title: c.tx.done[spec.kind] });
        await spec.onConfirmed?.();
        await refresh();
        return true;
      } catch (e) {
        setFailedAt(at);
        setError(describe(e));
        await refresh();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [address, burn, confirm, refresh, sources, toast, wallet],
  );

  const steps: Step[] = useMemo(() => {
    const order: Phase[] = keyed ? ["preparing", "signing", "wallet", "pending", "confirmed"] : ["preparing", "wallet", "pending", "confirmed"];
    const cur = failedAt ?? phase;
    const idx = cur ? order.indexOf(cur) : -1;
    return order.map((p, i): Step => {
      let state: Step["state"] = "pending";
      if (i < idx) state = "done";
      else if (i === idx) state = failedAt ? "failed" : p === "confirmed" ? "done" : "current";
      return { key: p, label: c.tx[p], state };
    });
  }, [failedAt, keyed, phase]);

  const reset = useCallback(() => {
    setPhase(null);
    setFailedAt(null);
    setError(null);
  }, []);

  const status = failedAt ? "failed" : phase === "confirmed" ? "confirmed" : phase ? "running" : "idle";
  return { run, steps, status, active: phase !== null, busy, error, reset, ready: !!wallet && !!address };
}

export function describe(e: unknown): string {
  if (isUserRejection(e)) return c.tx.rejected;
  if (e instanceof DigestCheckError) return e.problem === "mismatch" ? c.tx.digestMismatch : c.tx.digestReads;
  const name = revertName(e);
  if (name) return c.tx.reverted(c.errors[name] ?? name);
  return shortError(e);
}
