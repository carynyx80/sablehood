"use client";

import { AnimatePresence, motion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { defaultSources, type DualReadResult } from "@/lib/dualRead";
import { env } from "@/lib/env";
import { formatInteger } from "@/lib/format";
import { normalizeScanInput, readExposure, verdictFrom, type ExposureRead, type ExposureVerdict } from "@/lib/scan";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Skeleton } from "../ui/Skeleton";
import { cx } from "../ui/cx";

interface Result {
  chain: string;
  read: DualReadResult<ExposureRead> | null;
}

const ethSources = env.NEXT_PUBLIC_ETH_MAINNET_RPC
  ? [
      {
        label: copy.status.sourceLabels.ethMainnet,
        url: env.NEXT_PUBLIC_ETH_MAINNET_RPC,
        client: createPublicClient({ chain: mainnet, transport: http(env.NEXT_PUBLIC_ETH_MAINNET_RPC, { timeout: 8_000, retryCount: 1 }) }),
      },
    ]
  : null;

export function ScanForm() {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run(input);
  };

  const run = async (raw: string) => {
    const address = normalizeScanInput(raw);
    if (!address) {
      setError(copy.scan.invalid);
      return;
    }
    setError(null);
    setBusy(true);
    setResults(null);
    const jobs: Promise<Result>[] = [
      readExposure(address, defaultSources()).then((read) => ({ chain: activeChainConfig.name, read })),
    ];
    if (ethSources) jobs.push(readExposure(address, ethSources).then((read) => ({ chain: copy.scan.ethTitle, read })));
    setResults(await Promise.all(jobs));
    setBusy(false);
  };

  return (
    <div className="grid gap-6">
      <Suspense fallback={null}>
        <Prefill
          onAddress={(a) => {
            setInput(a);
            void run(a);
          }}
        />
      </Suspense>
      <form onSubmit={submit} className="card p-4 sm:p-6" noValidate>
        <label htmlFor="scan-address" className="text-sm text-lichen">
          {copy.scan.label}
        </label>
        <div className="mt-2 flex flex-col gap-3 sm:flex-row">
          <input
            id="scan-address"
            name="address"
            autoComplete="off"
            spellCheck={false}
            placeholder={copy.scan.placeholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "scan-error" : undefined}
            className="field flex-1 font-mono text-[0.95rem]"
          />
          <Button type="submit" variant="primary" size="lg" disabled={busy} data-testid="scan-submit">
            {copy.scan.submit}
          </Button>
        </div>
        {error && (
          <p id="scan-error" role="alert" className="mt-2 text-sm text-ember">
            {error}
          </p>
        )}
      </form>

      <div aria-live="polite" className="grid gap-4">
        {busy && (
          <div className="card p-6">
            <p className="text-sm text-lichen">{copy.scan.reading}</p>
            <Skeleton className="mt-4 h-7 w-2/3" />
            <Skeleton className="mt-3 h-4 w-full" />
          </div>
        )}
        <AnimatePresence>
          {results?.map((r) => (
            <motion.div key={r.chain} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
              <Verdict result={r} />
            </motion.div>
          ))}
        </AnimatePresence>
        {results && !ethSources && <Callout tone="info">{copy.scan.ethNotConfigured}</Callout>}
      </div>
      <p className="text-sm text-lichen">{copy.scan.limits}</p>
    </div>
  );
}

function Verdict({ result }: { result: Result }) {
  const r = result.read;
  if (!r || r.status === "unavailable") {
    return (
      <div className="card p-6" data-testid="scan-verdict" data-verdict="unavailable">
        <p className="type-h3 text-bone">{copy.scan.sources.unavailable}</p>
        <p className="type-label mt-1 text-lichen">{result.chain}</p>
      </div>
    );
  }
  if (r.status === "disagree") {
    return (
      <div className="card border-ember! p-6" data-testid="scan-verdict" data-verdict="disagree">
        <p className="text-ember">{copy.scan.sources.disagree}</p>
        <p className="type-label mt-1 text-lichen">{result.chain}</p>
      </div>
    );
  }
  const v: ExposureVerdict = verdictFrom(r.value);
  const block = formatInteger(r.blockNumber);
  const t = copy.scan.verdicts[v.kind];
  const body =
    v.kind === "exposed" || v.kind === "delegated"
      ? copy.scan.verdicts[v.kind].body(copy.scan.txs(v.txCount), result.chain)
      : v.kind === "not-seen"
        ? copy.scan.verdicts["not-seen"].body(result.chain)
        : copy.scan.verdicts.contract.body;
  return (
    <div className="card p-6" data-testid="scan-verdict" data-verdict={v.kind}>
      <p className={cx("type-h2", v.kind === "exposed" || v.kind === "delegated" ? "text-lamp" : v.kind === "not-seen" ? "text-frost" : "text-bone")}>
        {t.title}
      </p>
      <p className="type-label mt-1 text-lichen">{result.chain}</p>
      <p className="mt-2 text-bone">{body}</p>
      <p className="mt-2 text-lichen">{t.next}</p>
      <p className="mt-4 text-xs text-lichen">
        {r.status === "agree" ? copy.scan.sources.agree(r.sources, block) : copy.scan.sources.single(r.sources[0] ?? "", block)}
      </p>
    </div>
  );
}

/** `/scan?address=0x…` (sent by the header's "Paste a token or address"): fills in the address and runs the scan. */
function Prefill({ onAddress }: { onAddress: (address: string) => void }) {
  const address = useSearchParams().get("address");
  useEffect(() => {
    if (address) onAddress(address);
    // Runs when the address in the URL changes, not when the callback's identity does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);
  return null;
}
