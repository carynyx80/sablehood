"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { vaultCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";
import { dualRead, type ReadSource } from "@/lib/dualRead";
import type { PublicClient } from "viem";
import type { ProofVectorRow } from "@/generated/proofVectors";
import { outcomeOf, runLocal, summarize, verifyOnChain, type VectorOutcome, type VectorResult } from "@/lib/vault/vectors";
import { Panel } from "../vault/parts";

const p = vaultCopy.proof;

/** The 28 vectors, loaded on demand so they are not part of the first page load. */
export function useProofVectors(): { rows: ProofVectorRow[] | null; warning: string } {
  const [state, setState] = useState<{ rows: ProofVectorRow[] | null; warning: string }>({ rows: null, warning: "" });
  useEffect(() => {
    let live = true;
    void import("@/generated/proofVectors").then((m) => live && setState({ rows: m.PROOF_VECTORS, warning: m.PROOF_VECTOR_WARNING }));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

const tone: Record<VectorOutcome, "rise" | "ember" | "neutral"> = { pass: "rise", fail: "ember", unavailable: "neutral" };

function Outcome({ o }: { o: VectorOutcome | undefined }) {
  if (!o) return <span className="text-lichen">–</span>;
  return <Badge tone={tone[o]}>{p[o]}</Badge>;
}

/**
 * Runs the 28 vectors in this browser and, when `verifier` and `sources` are given, through the deployed
 * verifier contract on both RPCs. A contract result counts only when both RPCs agree.
 */
export function VectorsPanel({
  verifier,
  sources,
  title = p.vectorsTitle,
  lead = p.vectorsLead,
  onLoad,
  localOnly = false,
}: {
  verifier?: Address | null;
  sources?: (ReadSource & { client: PublicClient })[];
  title?: string;
  lead?: string;
  onLoad?: (row: ProofVectorRow) => void;
  /** Browser-only run (the offline screen): no contract column and no network. */
  localOnly?: boolean;
}) {
  const { rows, warning } = useProofVectors();
  const [local, setLocal] = useState<VectorResult[] | null>(null);
  const [chain, setChain] = useState<VectorResult[] | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (!rows) return;
    setBusy(true);
    setLocal(null);
    setChain(null);
    // Yield once so the busy state paints before the hashing starts.
    await new Promise((r) => setTimeout(r, 0));
    setLocal(runLocal(rows));
    if (localOnly) {
      setBusy(false);
      return;
    }
    if (verifier && sources && sources.length > 0) {
      const r = await dualRead((s, block) => Promise.all(rows.map((v) => verifyOnChain(s.client, verifier, v, block))), sources);
      const got = r.status === "agree" ? r.value : null;
      setChain(rows.map((v, i) => ({ no: v.no, expected: v.expected, got: got ? got[i]! : null, outcome: outcomeOf(v.expected, got ? got[i]! : null) })));
    } else {
      setChain(rows.map((v) => ({ no: v.no, expected: v.expected, got: null, outcome: "unavailable" })));
    }
    setBusy(false);
  }, [localOnly, rows, sources, verifier]);

  const ls = local ? summarize(local) : null;
  const cs = chain ? summarize(chain) : null;
  return (
    <Panel
      title={title}
      lead={lead}
      testId="vectors"
      aside={
        <Button variant="primary" onClick={run} disabled={!rows || rows.length === 0 || busy} data-testid="vectors-run">
          {busy ? p.running : p.run}
        </Button>
      }
    >
      {rows && rows.length === 0 && <p className="text-lichen">{p.noVectors}</p>}
      {(ls || cs) && (
        <p className="mb-4 flex flex-wrap gap-4 text-sm">
          {ls && (
            <span data-testid="vectors-local-summary" data-pass={ls.pass} data-total={ls.total}>
              {p.local}: <span className="text-bone tnum">{p.summary(ls.pass, ls.total)}</span>
            </span>
          )}
          {cs && (
            <span data-testid="vectors-chain-summary" data-pass={cs.pass} data-unavailable={cs.unavailable} data-total={cs.total}>
              {p.chain}: <span className="text-bone tnum">{cs.unavailable === cs.total ? p.unavailable : p.summary(cs.pass, cs.total)}</span>
            </span>
          )}
        </p>
      )}
      {!verifier && !localOnly && <p className="mb-3 text-xs text-lichen">{p.chainNotDeployed}</p>}
      {rows && rows.length > 0 && (
        // Focusable so keyboard users can scroll the table when it has no buttons in it (axe scrollable-region-focusable).
        <div className="max-h-[28rem] overflow-auto rounded-xl border border-seam" tabIndex={0} role="region" aria-label={title}>
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="sticky top-0 bg-moss text-xs text-lichen">
              <tr>
                <th className="px-3 py-2 font-normal">{p.no}</th>
                <th className="px-3 py-2 font-normal">{p.corruption}</th>
                <th className="px-3 py-2 font-normal">{p.expected}</th>
                <th className="px-3 py-2 font-normal">{p.local}</th>
                {!localOnly && <th className="px-3 py-2 font-normal">{p.chain}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((v, i) => (
                <tr key={v.no} className="border-t border-seam">
                  <td className="px-3 py-2 text-lichen tnum">
                    {onLoad ? (
                      <button type="button" className="min-h-11 text-bone underline decoration-rule underline-offset-4 hover:decoration-bone sm:min-h-0" onClick={() => onLoad(v)} aria-label={p.loadVector(v.no)}>
                        {v.no}
                      </button>
                    ) : (
                      v.no
                    )}
                  </td>
                  <td className="px-3 py-2 text-bone">{v.corruption}</td>
                  <td className={cx("px-3 py-2", v.expected ? "text-rise" : "text-ember")}>{v.expected ? p.valid : p.invalid}</td>
                  <td className="px-3 py-2">
                    <Outcome o={local?.[i]?.outcome} />
                  </td>
                  {!localOnly && (
                    <td className="px-3 py-2">
                      <Outcome o={chain?.[i]?.outcome} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {warning && <p className="mt-3 text-xs text-lichen">{p.seedNote}</p>}
    </Panel>
  );
}
