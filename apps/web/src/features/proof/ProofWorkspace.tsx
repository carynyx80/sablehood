"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { vaultCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { PQ_GAS } from "@/generated/pqGas";
import type { Deployment } from "@/lib/deployments";
import { dualRead, type DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";
import { resolveContracts } from "@/lib/vault/contracts";
import { readVerifierInfo, sameAddress, type VerifierInfo } from "@/lib/vault/verifierInfo";
import { useSources } from "../vault/hooks";
import { HexValue, Panel, ReadStatus, Row } from "../vault/parts";
import { CheckSignaturePanel, type SignatureInput } from "./CheckSignature";
import { VectorsPanel } from "./Vectors";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const PROOF_CONTRACTS = ["WotsVerifier", "SableVault", "SableVerifierRouter"];

export interface ProofWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

const p = vaultCopy.proof;

/**
 * /proof: the 28 vectors in the browser and through the deployed verifier, a step-by-step signature check,
 * the vault's immutable verifier beside the router's admin-changeable directory, code hashes and measured gas.
 * Without a deployment the browser checks still run and the contract columns say "unavailable".
 */
export function ProofWorkspace({ deployment }: ProofWorkspaceProps) {
  const sources = useSources();
  const { addresses } = resolveContracts(deployment, PROOF_CONTRACTS);
  const [initial, setInitial] = useState<SignatureInput | null>(null);
  const verifier = addresses.WotsVerifier ?? null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6" data-testid="proof-live">
      <VectorsPanel
        verifier={verifier}
        sources={sources}
        onLoad={(v) => setInitial({ digest: v.digest, root: v.root, leaf: String(v.leaf), sig: v.sig })}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
        <CheckSignaturePanel initial={initial} verifier={verifier} sources={sources} />
        <div className="flex min-w-0 flex-col gap-6">
          <VerifierPanel deployment={deployment} />
          <GasPanel />
        </div>
      </div>
    </div>
  );
}

function VerifierPanel({ deployment }: { deployment: Deployment | null }) {
  const sources = useSources();
  const { addresses, missing } = resolveContracts(deployment, PROOF_CONTRACTS);
  const [r, setR] = useState<DualReadResult<VerifierInfo> | null>(null);
  const [busy, setBusy] = useState(false);
  const all = deployment?.contracts ?? {};
  const read = useCallback(async () => {
    setBusy(true);
    const contracts = Object.fromEntries(Object.values(all).map((c) => [c.name, c.address])) as Record<string, Address>;
    setR(await dualRead((s, b) => readVerifierInfo(s.client, { vault: addresses.SableVault, router: addresses.SableVerifierRouter, contracts }, b), sources));
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deployment, sources]);
  useEffect(() => {
    if (missing.length < PROOF_CONTRACTS.length) void read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read]);

  if (missing.length === PROOF_CONTRACTS.length) {
    return (
      <Panel title={p.verifierTitle} lead={p.verifierLead} testId="verifier-info">
        <p className="text-lichen">{p.chainNotDeployed}</p>
      </Panel>
    );
  }
  const v = r && (r.status === "agree" || r.status === "single") ? r.value : null;
  const addr = (a: Address | null) => (a && !/^0x0{40}$/i.test(a) ? <HexValue value={a} /> : <span className="text-lichen">{p.none}</span>);
  return (
    <Panel title={p.verifierTitle} lead={p.verifierLead} testId="verifier-info">
      <ReadStatus result={r} onRefresh={() => void read()} busy={busy} sourceCount={sources.length} />
      {v && (
        <>
          <dl className="mt-4">
            <Row k={p.vaultVerifier} testId="vault-verifier">
              {addr(v.vaultVerifier)}
            </Row>
            <Row k={p.routerScheme(2)}>
              {addr(v.routerWots)}
              {v.routerWots && (
                <Badge tone={sameAddress(v.routerWots, v.vaultVerifier) ? "frost" : "lamp"} className="mt-1">
                  {sameAddress(v.routerWots, v.vaultVerifier) ? p.same : p.differs}
                </Badge>
              )}
            </Row>
            <Row k={p.routerScheme(1)}>{addr(v.routerEcdsa)}</Row>
            <Row k={p.routerAdmin}>{addr(v.routerAdmin)}</Row>
            <Row k={p.routerPending}>{addr(v.routerPendingAdmin)}</Row>
          </dl>
          <p className="mt-5 text-sm text-lichen">{p.codeHashes}</p>
          <dl className="mt-2">
            {Object.entries(v.codeHashes).map(([name, h]) => (
              <Row key={name} k={name}>
                {h ? <HexValue value={h} /> : <span className="text-lichen">{p.none}</span>}
              </Row>
            ))}
          </dl>
          <p className="mt-3 text-xs text-lichen">{p.noPublished}</p>
        </>
      )}
    </Panel>
  );
}

function GasPanel() {
  const g = PQ_GAS;
  if (!g) {
    return (
      <Panel title={p.gasTitle}>
        <p className="text-lichen">{p.gasNone}</p>
      </Panel>
    );
  }
  const rows = Object.entries(g).filter(([, v]) => typeof v === "number") as [string, number][];
  return (
    <Panel title={p.gasTitle} lead={p.gasLead(String(g.commit ?? "").slice(0, 12))} testId="gas">
      <dl>
        {rows.map(([k, v]) => (
          <Row key={k} k={k}>
            <span className="type-figure">{formatInteger(v)}</span>
          </Row>
        ))}
      </dl>
    </Panel>
  );
}
