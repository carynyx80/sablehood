"use client";

import { SableGovernorAbi, SableMultisigAbi } from "@sablehood/abi";
import { IndexedDbLedger, buildTreeInWorker, createSigner, discoverEpoch, mnemonic, type Seeds, type Tree } from "@sablehood/wots";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAccount, useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { governCopy, perpsCopy } from "@/config";
import { WalletButton } from "@/components/shell/WalletButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { ReadStatus } from "@/features/trade/parts";
import { HexValue, Panel, Row } from "@/features/vault/parts";
import { canSign as canSignResult, defaultSources, dualRead } from "@/lib/dualRead";
import type { Deployment, GovernorCall } from "@/lib/deployments";
import { formatDuration, formatInteger, shortAddress } from "@/lib/format";
import {
  callStep,
  checkOwnerSignature,
  describeCall,
  executeDigestLocal,
  executeTypedData,
  localGovDigest,
  packSignatures,
  proposeData,
  readGovDigest,
  readGovern,
  readGuardianUsed,
  signingDeadline,
  type Address,
  type CallStatus,
  type CallStep,
  type ExecuteMessage,
  type GovernSnapshot,
  type OwnerSignature,
} from "@/lib/govern/govern";
import { leafUsed } from "@/lib/perps/keys";
import { canSign, useDualRead, useTx, valueOf } from "@/lib/perps/hooks";
import { OFFLINE_LEDGER_DB } from "@/lib/vault/offline";
import { activeChain } from "@/lib/viemChains";

const g = governCopy;

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const GOVERN_CONTRACTS = ["SableGovernor", "SableMultisig"];

/** Highest guardian key epoch tried when matching the phrase to the governor's root (one per rotation). */
const MAX_GUARDIAN_EPOCH = 7;

const SIGS_KEY = "govern:sigs:v1";
const DEADLINE_KEY = "govern:deadline:v1";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key: string, v: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage disabled: signatures stay in memory for this visit
  }
}

export function GovernWorkspace({ deployment }: { deployment: Deployment | null }) {
  const governor = deployment?.contracts.SableGovernor?.address ?? null;
  const calls = useMemo(() => deployment?.perps?.governorCalls ?? [], [deployment]);
  if (!governor || !deployment?.contracts.SableMultisig) return <NotDeployed contracts={GOVERN_CONTRACTS} />;
  if (calls.length === 0) return <p className="card type-body p-5 text-lichen md:p-6" data-testid="govern-none">{g.none}</p>;
  return <GovernLive governor={governor} calls={calls} />;
}

/** One pending multisig execution: the call, the Execute message and its digest. */
interface Pending {
  status: CallStatus;
  message: ExecuteMessage;
  digest: `0x${string}`;
}

function GovernLive({ governor, calls }: { governor: Address; calls: GovernorCall[] }) {
  const read = useDualRead(["govern", governor, String(calls.length)], (c, b) => readGovern(c, governor, calls, b));
  const s = valueOf(read.data);
  const signOk = canSign(read.data);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const t = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(t);
  }, []);
  // Chain time when it is ahead of this clock, so steps never open early.
  const clock = s && s.blockTimestamp > now ? s.blockTimestamp : now;
  // One lime action per screen: the first step with work waiting leads; the others show their actions as outlines.
  const lead: 1 | 2 | 3 | null = !s
    ? null
    : s.calls.some((c) => callStep(c, clock) === "propose")
      ? 1
      : s.calls.some((c) => callStep(c, clock) === "queue")
        ? 2
        : s.calls.some((c) => callStep(c, clock) === "execute")
          ? 3
          : null;

  return (
    <div className="flex flex-col gap-6" data-testid="govern-workspace">
      <ReadStatus r={read.data} testId="govern-read" />
      {s && (
        <>
          <CallList s={s} clock={clock} />
          <OwnersStep s={s} governor={governor} clock={clock} signOk={signOk} lead={lead === 1} />
          <GuardianStep s={s} governor={governor} clock={clock} signOk={signOk} lead={lead === 2} />
          <ExecuteStep s={s} governor={governor} clock={clock} signOk={signOk} lead={lead === 3} />
        </>
      )}
    </div>
  );
}

const stepTone: Record<CallStep, "neutral" | "gild" | "frost" | "rise" | "lamp"> = {
  notAllowed: "lamp",
  propose: "neutral",
  queue: "gild",
  wait: "frost",
  execute: "gild",
  done: "rise",
};

function callName(call: GovernorCall): string {
  const d = describeCall(call.data);
  return d ? `${d.fn}(${d.args})` : g.unknownFn;
}

function CallList({ s, clock }: { s: GovernSnapshot; clock: bigint }) {
  return (
    <Panel title={g.calls} testId="govern-calls">
      <ol className="flex flex-col divide-y divide-seam">
        {s.calls.map((c, i) => {
          const step = callStep(c, clock);
          const p = c.proposal;
          return (
            <li key={i} className="py-4 first:pt-0 last:pb-0" data-testid={`govern-call-${i}`} data-step={step}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="type-label text-lichen">{g.call(i + 1)}</span>
                <span className="type-machine break-all text-bone">{callName(c.call)}</span>
                <Badge tone={stepTone[step]} dot>
                  {g.state[step]}
                </Badge>
                {p && <span className="type-small text-lichen tnum">{g.proposal(p.id.toString())}</span>}
              </div>
              <dl>
                <Row k={g.target}>
                  <HexValue value={c.call.target} />
                </Row>
                <Row k={g.calldata}>
                  <details>
                    <summary className="type-machine cursor-pointer text-lichen">{shortAddress(c.call.data, 10, 8)}</summary>
                    <HexValue value={c.call.data} />
                  </details>
                </Row>
                {p && (p.state === "proposed" || p.state === "queued") && (
                  <Row k={g.eta}>
                    {g.utc(new Date(Number(p.eta) * 1000))}
                    {clock < p.eta && <span className="block text-sm text-lichen sm:ml-3 sm:inline">{g.remaining(formatDuration(Number(p.eta - clock)))}</span>}
                  </Row>
                )}
              </dl>
              {step === "notAllowed" && <p className="type-small mt-2 text-lichen">{g.notAllowedBody}</p>}
              {step === "propose" && p?.state === "proposed" && <p className="type-small mt-2 text-lichen">{g.windowClosed}</p>}
              {step === "propose" && p?.state === "cancelled" && <p className="type-small mt-2 text-lichen">{g.cancelled}</p>}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

// ------------------------------------------------------------------ 1. owners

function OwnersStep({ s, governor, clock, signOk, lead }: { s: GovernSnapshot; governor: Address; clock: bigint; signOk: boolean; lead: boolean }) {
  const config = useConfig();
  const { address, chainId } = useAccount();
  const { send, busy } = useTx();
  const [sigs, setSigs] = useState<Record<string, OwnerSignature[]>>({});
  const [paste, setPaste] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<bigint | null>(null);

  useEffect(() => setSigs(loadJson(SIGS_KEY, {})), []);
  // One deadline per multisig nonce, kept in this browser so both owner wallets sign the same message.
  useEffect(() => {
    const stored = loadJson<Record<string, string>>(DEADLINE_KEY, {});
    const key = `${s.multisig}:${s.nonce}`;
    const prev = stored[key] ? BigInt(stored[key]) : null;
    const d = prev !== null && prev > clock + 3_600n ? prev : signingDeadline(clock);
    if (prev !== d) saveJson(DEADLINE_KEY, { ...stored, [key]: d.toString() });
    setDeadline(d);
    // Only a new nonce picks a new deadline; the clock ticking does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.multisig, s.nonce]);

  // Calls waiting for the owners, in order: the k-th is signed at nonce + k, so they can be sent one after another.
  const pending: Pending[] = useMemo(() => {
    if (deadline === null) return [];
    return s.calls
      .filter((c) => callStep(c, clock) === "propose")
      .map((status, k) => {
        const message: ExecuteMessage = { target: governor, value: 0n, data: proposeData(status.call), nonce: s.nonce + BigInt(k), deadline };
        return { status, message, digest: executeDigestLocal(activeChain.id, s.multisig, message) };
      });
  }, [s, clock, governor, deadline]);

  const store = (next: Record<string, OwnerSignature[]>) => {
    setSigs(next);
    saveJson(SIGS_KEY, next);
  };
  const add = (digest: string, o: OwnerSignature, base: Record<string, OwnerSignature[]>) => {
    const list = (base[digest] ?? []).filter((x) => x.signer.toLowerCase() !== o.signer.toLowerCase());
    return { ...base, [digest]: [...list, o] };
  };
  const have = (p: Pending) => (sigs[p.digest] ?? []).filter((x) => s.owners.some((o) => o.toLowerCase() === x.signer.toLowerCase()));
  const isOwner = !!address && s.owners.some((o) => o.toLowerCase() === address.toLowerCase());
  const ready = pending.filter((p) => BigInt(have(p).length) >= s.threshold);
  // Executions must go in nonce order: send the ready prefix.
  const sendable = pending.slice(0, pending.findIndex((p) => !ready.includes(p)) === -1 ? pending.length : pending.findIndex((p) => !ready.includes(p)));
  const mine = (p: Pending) => !!address && have(p).some((x) => x.signer.toLowerCase() === address.toLowerCase());
  const toSign = pending.filter((p) => !mine(p));

  const signAll = async () => {
    if (!address) return;
    if (chainId !== activeChain.id) return setError(g.wrongChain(activeChain.name));
    setError(null);
    try {
      let next = sigs;
      for (const p of toSign) {
        const onChain = await dualRead(
          (src, b) =>
            src.client.readContract({
              address: s.multisig,
              abi: SableMultisigAbi,
              functionName: "executeDigest",
              args: [p.message.target, p.message.value, p.message.data, p.message.nonce, p.message.deadline],
              blockNumber: b,
            }),
          defaultSources(),
        );
        if (!canSignResult(onChain) || onChain.status !== "agree") throw new Error(perpsCopy.reads.signingOff);
        if (onChain.value.toLowerCase() !== p.digest.toLowerCase()) throw new Error(g.owners.digestMismatch);
        const raw = await signTypedData(config, { account: address, ...executeTypedData(activeChain.id, s.multisig, p.message) });
        const ok = await checkOwnerSignature(activeChain.id, s.multisig, p.message, raw, s.owners);
        if (!ok) throw new Error(g.owners.notOwner);
        next = add(p.digest, ok, next);
        store(next);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0]! : String(e));
    }
  };

  const addPasted = async () => {
    setError(null);
    for (const p of pending) {
      const ok = await checkOwnerSignature(activeChain.id, s.multisig, p.message, paste, s.owners);
      if (ok) {
        store(add(p.digest, ok, sigs));
        setPaste("");
        return;
      }
    }
    setError(g.owners.pasteBad);
  };

  const sendAll = async () => {
    for (const p of sendable) {
      const r = await send(g.tx.propose(describeCall(p.status.call.data)?.fn ?? ""), {
        address: s.multisig,
        abi: SableMultisigAbi,
        functionName: "execute",
        args: [p.message.target, p.message.value, p.message.data, p.message.deadline, packSignatures(have(p))],
      });
      if (!r.ok) return;
    }
  };

  return (
    <Panel step={1} title={g.owners.title} lead={g.owners.lead(s.threshold.toString(), String(s.owners.length))} testId="govern-owners">
      {pending.length === 0 ? (
        <p className="type-small text-lichen">{g.owners.proposed}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <dl>
            <Row k={g.owners.nonce}>{formatInteger(s.nonce)}</Row>
            {deadline !== null && <Row k={g.owners.deadline}>{g.utc(new Date(Number(deadline) * 1000))}</Row>}
            <Row k={g.owners.signer}>{address ? <span className="type-machine">{shortAddress(address)}</span> : lead ? <WalletButton /> : <span className="type-small text-lichen">{g.connect}</span>}</Row>
          </dl>
          <ul className="flex flex-col divide-y divide-seam border-y border-seam">
            {pending.map((p) => (
              <li key={p.digest} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid="govern-owner-sigs">
                <span className="type-machine break-all text-bone">{callName(p.status.call)}</span>
                <span className="text-xs text-lichen tnum">
                  {g.owners.signed(have(p).length, Number(s.threshold))}
                  {have(p).length > 0 && <span className="block sm:text-right">{`${g.owners.signedBy} ${have(p).map((x) => shortAddress(x.signer)).join(", ")}`}</span>}
                </span>
              </li>
            ))}
          </ul>
          {address && !isOwner && <p className="type-small text-lichen">{g.owners.notOwner}</p>}
          <div className="flex flex-wrap gap-2">
            {isOwner && toSign.length > 0 && (
              <Button variant={lead ? "primary" : "secondary"} disabled={!signOk} onClick={signAll} data-testid="govern-sign">
                {g.owners.signAll(toSign.length)}
              </Button>
            )}
            {sendable.length > 0 && (
              <Button variant={lead && !(isOwner && toSign.length > 0) ? "primary" : "secondary"} disabled={!signOk || !address || busy !== null} onClick={sendAll} data-testid="govern-propose">
                {g.owners.sendAll(sendable.length)}
              </Button>
            )}
          </div>
          <details>
            <summary className="type-small cursor-pointer text-lichen">{g.owners.paste}</summary>
            <div className="mt-2 flex flex-col gap-2">
              <p className="type-small text-lichen">{g.owners.pasteHelp}</p>
              <textarea
                rows={2}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                spellCheck={false}
                aria-label={g.owners.paste}
                className="field h-auto p-3 font-mono text-xs"
              />
              <Button size="sm" className="self-start" disabled={paste.trim() === ""} onClick={addPasted}>
                {g.owners.add}
              </Button>
            </div>
          </details>
          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ 2. guardian

type Built = { epoch: number; seeds: Seeds; tree: Tree };

function GuardianStep({ s, governor, clock, signOk, lead }: { s: GovernSnapshot; governor: Address; clock: bigint; signOk: boolean; lead: boolean }) {
  const { address } = useAccount();
  const { send, busy } = useTx();
  const [phrase, setPhrase] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState<number[]>([]);
  const working = useRef(false);
  const ledger = useMemo(() => new IndexedDbLedger({ dbName: OFFLINE_LEDGER_DB }), []);
  const waiting = s.calls.filter((c) => callStep(c, clock) === "queue");
  // The keys are only good for the root they were matched against.
  useEffect(() => {
    if (built && built.tree.root.toLowerCase() !== s.guardianRoot.toLowerCase()) setBuilt(null);
  }, [built, s.guardianRoot]);

  const build = async () => {
    if (working.current) return;
    working.current = true;
    setError(null);
    setBuilt(null);
    let worker: Worker | null = null;
    try {
      const words = phrase.trim().toLowerCase().split(/\s+/).join(" ");
      const master = mnemonic.toEntropy(words);
      worker = new Worker(new URL("../../lib/perps/wots.worker.ts", import.meta.url), { type: "module" });
      const w = worker;
      const res = await discoverEpoch({
        master,
        chainId: activeChain.id,
        vault: governor,
        onChainRoot: s.guardianRoot,
        maxEpoch: MAX_GUARDIAN_EPOCH,
        build: (seeds, onProgress) => buildTreeInWorker(w, seeds, onProgress),
        onEpoch: (e) => setProgress(g.guardian.epoch(e)),
        onProgress: (d, t) => setProgress(g.guardian.building(`${Math.floor((d / t) * 100)}%`)),
      });
      master.fill(0);
      if (!res) setError(g.guardian.noMatch);
      else setBuilt(res);
      setPhrase("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      worker?.terminate();
      setProgress(null);
      working.current = false;
    }
  };

  const queueAll = async () => {
    if (!built) return;
    setError(null);
    try {
      const signer = createSigner({ tree: built.tree, skSeed: built.seeds.skSeed, ledger });
      for (const c of waiting) {
        const p = c.proposal!;
        const bitmap = await dualRead((src, b) => readGuardianUsed(src.client, governor, s.guardianRoot, b), defaultSources());
        if (!canSignResult(bitmap) || bitmap.status !== "agree") throw new Error(perpsCopy.reads.signingOff);
        const digest = await dualRead((src, b) => readGovDigest(src.client, governor, p.id, b), defaultSources());
        if (digest.status !== "agree") throw new Error(perpsCopy.reads.signingOff);
        if (digest.value.toLowerCase() !== localGovDigest(activeChain.id, governor, p.id, c.call, p.eta).toLowerCase()) {
          throw new Error(g.guardian.digestMismatch);
        }
        const leaf = await signer.nextLeaf((l) => leafUsed(bitmap.value, l));
        const sig = await signer.signLeaf(leaf, digest.value);
        setUsed((u) => [...u, leaf]);
        const r = await send(g.tx.queue(p.id.toString()), {
          address: governor,
          abi: SableGovernorAbi,
          functionName: "queue",
          args: [p.id, leaf, sig],
        });
        if (r.hash) await signer.markBroadcast(leaf, r.hash);
        if (!r.ok) return;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Panel step={2} title={g.guardian.title} lead={g.guardian.lead} testId="govern-guardian">
      {waiting.length === 0 && !built ? (
        <p className="type-small text-lichen">{g.guardian.nothing}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {!built && (
            <>
              <label htmlFor="guardian-phrase" className="type-label text-lichen">
                {g.guardian.phrase}
              </label>
              <textarea
                id="guardian-phrase"
                data-testid="guardian-phrase"
                rows={3}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                aria-describedby="guardian-phrase-help"
                className="field h-auto p-3 font-mono text-sm"
              />
              <p id="guardian-phrase-help" className="type-small text-lichen">
                {g.guardian.phraseHelp}
              </p>
              <Button className="self-start" onClick={build} disabled={progress !== null || phrase.trim() === ""} data-testid="guardian-build">
                {progress ?? g.guardian.build}
              </Button>
            </>
          )}
          {built && (
            <>
              <p className="text-sm text-frost" data-testid="guardian-matched">
                {g.guardian.matched(built.epoch)}
              </p>
              <div className="flex flex-wrap gap-2">
                {waiting.length > 0 ? (
                  <Button variant={lead ? "primary" : "secondary"} disabled={!signOk || !address || busy !== null} onClick={queueAll} data-testid="guardian-queue">
                    {g.guardian.queueAll(waiting.length)}
                  </Button>
                ) : (
                  <p className="type-small text-lichen">{g.guardian.nothing}</p>
                )}
                <Button variant="ghost" onClick={() => setBuilt(null)}>
                  {g.guardian.forget}
                </Button>
              </div>
            </>
          )}
          {!address && <p className="type-small text-lichen">{g.connect}</p>}
          {used.map((l) => (
            <p key={l} className="text-xs text-lichen">
              {g.guardian.leaf(l)}
            </p>
          ))}
          <p className="text-xs text-lichen">{g.guardian.ledger}</p>
          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ 3. execute

function ExecuteStep({ s, governor, clock, signOk, lead }: { s: GovernSnapshot; governor: Address; clock: bigint; signOk: boolean; lead: boolean }) {
  const { address } = useAccount();
  const { send, busy } = useTx();
  const ready = s.calls.filter((c) => callStep(c, clock) === "execute");
  const run = async () => {
    for (const c of ready) {
      const id = c.proposal!.id;
      const r = await send(g.tx.execute(id.toString()), { address: governor, abi: SableGovernorAbi, functionName: "execute", args: [id] });
      if (!r.ok) return;
    }
  };
  return (
    <Panel step={3} title={g.execute.title} lead={g.execute.lead} testId="govern-execute">
      {ready.length === 0 ? (
        <p className="type-small text-lichen">{g.execute.nothing}</p>
      ) : (
        <div className="flex flex-col items-start gap-3">
          {!address && (lead ? <WalletButton /> : <p className="type-small text-lichen">{g.connect}</p>)}
          <Button variant={lead && address ? "primary" : "secondary"} disabled={!signOk || !address || busy !== null} onClick={run} data-testid="govern-execute-all">
            {ready.length === 1 ? g.execute.one : g.execute.all(ready.length)}
          </Button>
        </div>
      )}
    </Panel>
  );
}
