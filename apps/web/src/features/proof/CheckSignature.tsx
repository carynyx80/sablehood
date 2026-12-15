"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { WotsVerifierAbi } from "@sablehood/abi";
import { vaultCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { dualRead, type ReadSource } from "@/lib/dualRead";
import { explainSignature, type Explanation } from "@/lib/vault/explain";
import { AreaField, Field, HexValue, Panel, Row } from "../vault/parts";

const p = vaultCopy.proof;

export interface SignatureInput {
  digest: string;
  root: string;
  leaf: string;
  sig: string;
}

/** The recomputation, level by level. */
export function ExplanationView({ x }: { x: Explanation }) {
  return (
    <div className="mt-5 flex flex-col gap-4" data-testid="explanation" data-valid={x.valid}>
      {x.malformed ? (
        <Callout tone="danger" title={p.resultInvalid}>
          {p.malformed[x.malformed]}
        </Callout>
      ) : x.valid ? (
        <Callout tone="frost" title={p.resultValid} />
      ) : (
        <Callout tone="danger" title={p.resultInvalid} />
      )}
      {x.digits.length > 0 && (
        <div>
          <p className="text-sm text-ash">{p.digitsTitle}</p>
          <p className="mt-1 break-all font-mono text-xs leading-relaxed text-bone">
            {x.digits.slice(0, 64).map((d) => d.toString(16)).join("")}
            <span className="text-gild"> · {x.digits.slice(64).map((d) => d.toString(16)).join("")}</span>
          </p>
          <p className="mt-1 text-xs text-ash">{p.checksum(x.checksum)}</p>
        </div>
      )}
      {x.pubSeed && (
        <dl>
          <Row k={p.pubSeed}>
            <HexValue value={x.pubSeed} />
          </Row>
          {x.leafPk && (
            <Row k={p.leafPk}>
              <HexValue value={x.leafPk} />
            </Row>
          )}
        </dl>
      )}
      {x.path.length > 0 && (
        <div>
          <p className="text-sm text-ash">{p.path}</p>
          <ol className="mt-2 flex flex-col gap-2">
            {x.path.map((s) => (
              <li key={s.height} className="rounded-xl border border-transparent bg-stone/70 px-3 py-2">
                <p className="flex flex-wrap justify-between gap-2 text-xs text-ash">
                  <span>{p.level(s.height)}</span>
                  <span>{p.side[s.side]}</span>
                </p>
                <p className="mt-1 break-all font-mono text-[0.72rem] text-ash">
                  {p.sibling} {s.sibling}
                </p>
                <p className="break-all font-mono text-[0.72rem] text-bone">{s.node}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
      {x.computedRoot && (
        <dl>
          {x.merkleRoot && (
            <Row k={p.merkleRoot}>
              <HexValue value={x.merkleRoot} />
            </Row>
          )}
          <Row k={p.computedRoot}>
            <HexValue value={x.computedRoot} testId="computed-root" />
          </Row>
          {x.expectedRoot && (
            <Row k={p.expectedRoot}>
              <HexValue value={x.expectedRoot} />
            </Row>
          )}
        </dl>
      )}
    </div>
  );
}

/** Paste a signature and see it verified step by step; optionally also through the deployed verifier. */
export function CheckSignaturePanel({
  initial,
  verifier,
  sources,
}: {
  initial?: SignatureInput | null;
  verifier?: Address | null;
  sources?: (ReadSource & { client: PublicClient })[];
}) {
  const [f, setF] = useState<SignatureInput>({ digest: "", root: "", leaf: "", sig: "" });
  const [x, setX] = useState<Explanation | null>(null);
  const [onChain, setOnChain] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    if (initial) {
      setF(initial);
      setX(null);
      setOnChain(undefined);
    }
  }, [initial]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const leaf = /^\d{1,4}$/.test(f.leaf.trim()) ? Number(f.leaf.trim()) : -1;
    const r = explainSignature(f.digest, f.root, leaf, f.sig);
    setX(r);
    setOnChain(undefined);
    // The contract answers malformed signatures too (with false); only inputs that cannot be ABI-encoded are skipped.
    const encodable = leaf >= 0 && r.malformed !== "hex" && r.malformed !== "digestLength" && r.malformed !== "rootLength";
    if (verifier && sources && sources.length > 0 && encodable) {
      const res = await dualRead(
        (s, block) =>
          s.client.readContract({ address: verifier, abi: WotsVerifierAbi, functionName: "verify", args: [f.digest.trim() as Hex, f.root.trim() as Hex, leaf, f.sig.trim() as Hex], blockNumber: block }),
        sources,
      );
      setOnChain(res.status === "agree" ? res.value : null);
    }
  };

  const set = (k: keyof SignatureInput) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  return (
    <Panel title={p.verifyTitle} lead={p.verifyLead} testId="check-signature">
      <form onSubmit={submit} className="grid gap-3">
        <Field label={p.digest} value={f.digest} onChange={set("digest")} data-testid="check-digest" />
        <Field label={p.root} value={f.root} onChange={set("root")} data-testid="check-root" />
        <Field label={p.leaf} inputMode="numeric" value={f.leaf} onChange={set("leaf")} data-testid="check-leaf" />
        <AreaField label={p.sig} value={f.sig} onChange={set("sig")} rows={4} data-testid="check-sig" />
        <Button type="submit" variant="primary" className="justify-self-start" data-testid="check-submit">
          {p.check}
        </Button>
      </form>
      {x && <ExplanationView x={x} />}
      {onChain !== undefined && (
        <p className="mt-3 text-sm text-ash" data-testid="check-onchain">
          {p.onChain}: {onChain === null ? <Badge>{p.unavailable}</Badge> : <Badge tone={onChain ? "rise" : "ember"}>{onChain ? p.valid : p.invalid}</Badge>}
        </p>
      )}
    </Panel>
  );
}
