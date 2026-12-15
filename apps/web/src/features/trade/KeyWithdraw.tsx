"use client";

import { SablePerpsAbi } from "@sablehood/abi";
import { IndexedDbLedger, buildTreeInWorker, createSigner, discoverEpoch, mnemonic, type Seeds, type Tree } from "@sablehood/wots";
import { useRef, useState } from "react";
import { perpsCopy } from "@/config";
import { useSound } from "@/components/providers/SoundProvider";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { canSign, defaultSources, dualRead } from "@/lib/dualRead";
import { formatSats } from "@/lib/format";
import type { Address, PerpsAddresses } from "@/lib/perps/addresses";
import { useTx } from "@/lib/perps/hooks";
import { MAX_EPOCH, leafUsed, localWithdrawDigest, readUsedBitmap, readWithdrawDigest } from "@/lib/perps/keys";
import { activeChain } from "@/lib/viemChains";

const c = perpsCopy.margin;

type Built = { epoch: number; seeds: Seeds; tree: Tree };

/** Keyed margin withdraw (quantum mode): wallet signature plus one WOTS+ leaf over marginWithdrawDigest. */
export function KeyWithdraw({
  a,
  sats,
  owner,
  root,
  amount,
  to,
  free,
  signOk,
}: {
  a: PerpsAddresses;
  sats: Address;
  owner: Address;
  root: `0x${string}`;
  amount: bigint | null;
  to: Address | null;
  free: bigint;
  signOk: boolean;
}) {
  const { send, busy } = useTx();
  const burn = useSound("burn");
  const [phrase, setPhrase] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaf, setLeaf] = useState<number | null>(null);
  const working = useRef(false);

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
        vault: a.perps,
        onChainRoot: root,
        maxEpoch: MAX_EPOCH,
        build: (seeds, onProgress) => buildTreeInWorker(w, seeds, onProgress),
        onEpoch: (e) => setProgress(c.epoch(e)),
        onProgress: (d, t) => setProgress(c.building(`${Math.floor((d / t) * 100)}%`)),
      });
      if (!res) setError(c.noMatch);
      else setBuilt(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      worker?.terminate();
      setProgress(null);
      working.current = false;
    }
  };

  const withdraw = async () => {
    if (!built || !amount || !to) return;
    setError(null);
    try {
      const signer = createSigner({ tree: built.tree, skSeed: built.seeds.skSeed, ledger: new IndexedDbLedger() });
      const bitmap = await dualRead((s, b) => readUsedBitmap(s.client, a.perps, root, b), defaultSources());
      if (!canSign(bitmap) || bitmap.status !== "agree") throw new Error(perpsCopy.reads.signingOff);
      const next = await signer.nextLeaf((l) => leafUsed(bitmap.value, l));
      const args = { views: a.views, perps: a.perps, chainId: activeChain.id, account: owner, root, sats, to, amount, leaf: next };
      const onChain = await dualRead((s, b) => readWithdrawDigest(s.client, args, b), defaultSources());
      if (onChain.status !== "agree") throw new Error(perpsCopy.reads.signingOff);
      if (onChain.value.toLowerCase() !== localWithdrawDigest(args).toLowerCase()) throw new Error(c.digestMismatch);
      setLeaf(next);
      const sig = await signer.signLeaf(next, onChain.value);
      burn();
      const r = await send(c.keyTitle, {
        address: a.perps,
        abi: SablePerpsAbi,
        functionName: "withdrawCollateral",
        args: [to, amount, next, sig],
      });
      if (r.hash) await signer.markBroadcast(next, r.hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#8fd8e833] bg-[#8fd8e80a] p-4" data-testid="key-withdraw">
      <h3 className="font-medium text-bone">{c.keyTitle}</h3>
      <p className="text-sm text-ash">{c.keyHelp}</p>
      <label htmlFor="margin-phrase" className="text-xs text-ash">
        {c.phrase}
      </label>
      <textarea
        id="margin-phrase"
        data-testid="margin-phrase"
        rows={3}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        value={phrase}
        onChange={(e) => setPhrase(e.target.value)}
        aria-describedby="margin-phrase-help"
        className="rounded-xl border border-seam bg-stone p-3 font-mono text-sm text-bone outline-none focus:border-[#8fd8e880]"
      />
      <p id="margin-phrase-help" className="text-xs text-ash">
        {c.phraseHelp}
      </p>
      <Button onClick={build} disabled={progress !== null || phrase.trim() === ""} data-testid="margin-build">
        {progress ?? c.build}
      </Button>
      {built && (
        <p className="text-sm text-frost" data-testid="margin-matched">
          {c.matched(built.epoch)}
        </p>
      )}
      {leaf !== null && <p className="text-xs text-ash">{c.leaf(leaf)}</p>}
      {built && (
        <Button
          variant="primary"
          data-testid="margin-key-withdraw"
          disabled={!signOk || busy !== null || !amount || amount > free || !to}
          onClick={withdraw}
        >
          {c.signAndSend}
          {amount ? ` · ${formatSats(amount)}` : ""}
        </Button>
      )}
      <p className="text-xs text-ash">{c.keyLedger}</p>
      {error && (
        <div data-testid="margin-key-error">
          <Callout tone="danger">{error}</Callout>
        </div>
      )}
    </div>
  );
}
