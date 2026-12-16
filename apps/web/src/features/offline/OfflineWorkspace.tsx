"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IndexedDbLedger, LeafAlreadySignedError, LeafRetiredError, createSigner, deriveSeeds, mnemonic, verify, type Hex, type Seeds, type Tree } from "@sablehood/wots";
import { vaultCopy } from "@/config";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CopyButton } from "@/components/ui/CopyButton";
import type { Deployment } from "@/lib/deployments";
import { activeChainConfig } from "@/lib/chains";
import { OFFLINE_LEDGER_DB, buildExport, exportFileName, parseAddress, parseChainId, parseDigest, parseEpoch, parseLeaf, type SignatureExport } from "@/lib/vault/offline";
import { createTreeWorker, percent } from "@/lib/vault/treeBuilder";
import { VectorsPanel } from "../proof/Vectors";
import { AreaField, ErrorLine, Field, HexValue, Panel, Row } from "../vault/parts";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const OFFLINE_CONTRACTS: string[] = [];

export interface OfflineWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

const o = vaultCopy.offline;

/** Separate from the vault screen's ledger, so guardian keys and vault keys never share bookkeeping. */
const LEDGER_DB = OFFLINE_LEDGER_DB;

interface Built {
  seeds: Seeds;
  tree: Tree;
  chainId: number;
  contract: Hex;
  epoch: number;
}

/**
 * Offline signing. The phrase, seeds and tree live in component state only and are dropped on Forget or when
 * the page is left. This component makes no network requests; the one-time-key ledger is kept in IndexedDB so
 * a key number cannot sign two different digests on this device.
 */
export function OfflineWorkspace({ deployment }: OfflineWorkspaceProps) {
  const [online, setOnline] = useState<boolean | null>(null);
  const [phrase, setPhrase] = useState("");
  const [generated, setGenerated] = useState(false);
  const [chainIdIn, setChainIdIn] = useState(String(activeChainConfig.id));
  const [contractIn, setContractIn] = useState(deployment?.contracts.SableVault?.address ?? "");
  const [epochIn, setEpochIn] = useState("0");
  const [built, setBuilt] = useState<Built | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [digestIn, setDigestIn] = useState("");
  const [leafIn, setLeafIn] = useState("");
  const [nextLeaf, setNextLeaf] = useState<number | null>(null);
  const [signError, setSignError] = useState<string | null>(null);
  const [signInfo, setSignInfo] = useState<string | null>(null);
  const [result, setResult] = useState<{ x: SignatureExport; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const ledger = useMemo(() => new IndexedDbLedger({ dbName: LEDGER_DB }), []);
  const seedsRef = useRef<Seeds | null>(null);
  const worker = useRef<ReturnType<typeof createTreeWorker> | null>(null);

  // Start the tree worker while the network is still available, so it keeps working offline.
  useEffect(() => {
    worker.current = createTreeWorker();
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const signer = useMemo(() => (built ? createSigner({ tree: built.tree, skSeed: built.seeds.skSeed, ledger }) : null), [built, ledger]);
  useEffect(() => {
    let live = true;
    if (signer) void signer.nextLeaf(() => false).then((l) => live && setNextLeaf(l)).catch(() => live && setNextLeaf(null));
    else setNextLeaf(null);
    return () => {
      live = false;
    };
  }, [signer, result]);

  const forget = () => {
    setPhrase("");
    setGenerated(false);
    setBuilt(null);
    seedsRef.current = null;
    setResult(null);
    setDigestIn("");
    setLeafIn("");
    setProgress(null);
  };
  // Nothing secret survives the component.
  useEffect(() => () => void (seedsRef.current = null), []);

  const build = async (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    const chainId = parseChainId(chainIdIn);
    const contract = parseAddress(contractIn);
    const epoch = parseEpoch(epochIn);
    if (chainId === null) return setKeyError(o.invalidChain);
    if (!contract) return setKeyError(o.invalidContract);
    if (epoch === null) return setKeyError(o.invalidEpoch);
    let m: Uint8Array;
    try {
      m = mnemonic.toEntropy(phrase);
    } catch {
      return setKeyError(o.phraseInvalid);
    }
    setKeyError(null);
    setBusy(true);
    try {
      const seeds = deriveSeeds(m, chainId, contract, epoch);
      m.fill(0);
      if (!worker.current) worker.current = createTreeWorker();
      const tree = await worker.current.build(seeds, (d, t) => setProgress(o.building(percent(d, t))));
      seedsRef.current = seeds;
      setBuilt({ seeds, tree, chainId, contract, epoch });
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const sign = async (e: FormEvent) => {
    e.preventDefault();
    if (!built || !signer) return;
    const digest = parseDigest(digestIn);
    if (!digest) return setSignError(o.invalidDigest);
    const leaf = leafIn.trim() === "" ? nextLeaf : parseLeaf(leafIn);
    if (leaf === null) return setSignError(o.invalidLeaf);
    setSignError(null);
    setSignInfo(null);
    setBusy(true);
    try {
      const before = await ledger.get(built.tree.root, leaf);
      const sig = await signer.signLeaf(leaf, digest);
      const x = buildExport({ chainId: built.chainId, contract: built.contract, epoch: built.epoch, root: built.tree.root, leaf, digest, sig });
      setResult({ x, ok: verify(digest, built.tree.root, leaf, sig) });
      if (before) setSignInfo(o.sameAgain);
    } catch (err) {
      if (err instanceof LeafRetiredError) setSignError(o.retired(leaf));
      else if (err instanceof LeafAlreadySignedError) setSignError(o.reused(leaf));
      else setSignError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const json = result ? JSON.stringify(result.x, null, 2) : "";
  const download = () => {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFileName(result.x);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="grid gap-6" data-testid="offline-live">
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <div data-testid="offline-network" data-online={online === null ? "unknown" : String(online)}>
            <Callout tone={online === false ? "frost" : "warn"} title={online === false ? o.networkOff : o.networkOn} />
          </div>

          <Panel step={1} title={o.stepKey} testId="offline-key">
            <form onSubmit={build} className="flex flex-col gap-4">
              <AreaField label={o.phrase} value={phrase} onChange={(e) => (setPhrase(e.target.value), setBuilt(null), setGenerated(false))} rows={3} data-testid="offline-phrase" />
              <div>
                <Button
                  size="sm"
                  onClick={() => {
                    setPhrase(mnemonic.generate());
                    setGenerated(true);
                    setBuilt(null);
                  }}
                  data-testid="offline-generate"
                >
                  {o.generate}
                </Button>
              </div>
              {generated && <Callout tone="warn">{o.generatedNote}</Callout>}
              <h3 className="mt-3 flex items-baseline gap-2.5 font-display text-xl text-bone">
                <span className="type-display text-[2rem] text-lichen">2</span>
                <span>{o.stepContext}</span>
              </h3>
              <p className="-mt-2 text-sm text-lichen">{o.contextLead}</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr]">
                <Field label={o.chainId} inputMode="numeric" value={chainIdIn} onChange={(e) => setChainIdIn(e.target.value)} data-testid="offline-chain" />
                <Field label={o.contract} value={contractIn} onChange={(e) => setContractIn(e.target.value)} data-testid="offline-contract" />
                <Field label={o.epoch} inputMode="numeric" value={epochIn} onChange={(e) => setEpochIn(e.target.value)} data-testid="offline-epoch" />
              </div>
              <ErrorLine>{keyError}</ErrorLine>
              {progress && (
                <p className="text-sm text-lichen" role="status">
                  {progress}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" disabled={busy} data-testid="offline-build">
                  {o.build}
                </Button>
                <Button variant="ghost" onClick={forget} data-testid="offline-forget">
                  {o.forget}
                </Button>
              </div>
            </form>
            {built && (
              <dl className="mt-4">
                <Row k={o.root}>
                  <HexValue value={built.tree.root} testId="offline-root" />
                </Row>
              </dl>
            )}
          </Panel>

          {built && (
            <Panel step={3} title={o.stepSign} testId="offline-sign">
              <form onSubmit={sign} className="flex flex-col gap-3">
                <Field label={o.digest} value={digestIn} onChange={(e) => setDigestIn(e.target.value)} data-testid="offline-digest" />
                <Field label={o.leaf} inputMode="numeric" value={leafIn} onChange={(e) => setLeafIn(e.target.value)} hint={nextLeaf !== null ? o.nextLeaf(nextLeaf) : undefined} data-testid="offline-leaf" />
                <ErrorLine>{signError}</ErrorLine>
                {signInfo && <p className="text-sm text-lichen" role="status">{signInfo}</p>}
                <Button type="submit" variant="primary" disabled={busy} className="self-start" data-testid="offline-sign-submit">
                  {o.sign}
                </Button>
              </form>
            </Panel>
          )}

          {result && (
            <Panel step={4} title={o.stepExport} lead={o.exportLead} testId="offline-export">
              {result.ok && <Callout tone="frost" title={o.verified} />}
              <pre className="mt-4 max-h-64 overflow-auto rounded-field bg-peat p-3 font-mono text-[0.72rem] leading-relaxed break-all whitespace-pre-wrap text-bone" data-testid="offline-json">
                {json}
              </pre>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={download} data-testid="offline-download">
                  {o.download}
                </Button>
                <CopyButton value={json} label={o.copyJson} />
              </div>
            </Panel>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={o.whereTitle} testId="offline-where">
            <dl>
              {o.where.map((w) => (
                <Row key={w.what} k={w.what}>
                  <span className="text-[0.95rem] text-bone/90">{w.where}</span>
                </Row>
              ))}
            </dl>
          </Panel>
          <VectorsPanel title={o.vectorsTitle} lead={o.vectorsLead} localOnly />
        </div>
      </div>
    </div>
  );
}
