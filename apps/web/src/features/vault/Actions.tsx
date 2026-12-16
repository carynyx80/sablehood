"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { SableKeysAbi, SableVaultAbi } from "@sablehood/abi";
import { createSigner, type Ledger, type Signer } from "@sablehood/wots";
import { copy, vaultCopy } from "@/config";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { StatusDot } from "@/components/ui/StatusLine";
import { Stepper } from "@/components/ui/Stepper";
import { dualRead } from "@/lib/dualRead";
import { formatUnits, parseUnits, shortAddress } from "@/lib/format";
import { agreedDigest, chainDigest, localDigest, type DigestRequest } from "@/lib/vault/digests";
import { EXIT_STATE, chainNow, countdown, exitStateAt, formatChainTime, formatCountdown } from "@/lib/vault/exit";
import { saveKey, type KeyRecord } from "@/lib/vault/keystore";
import { markSent, recordSigned, unconfirmed, type SignedAction, type SignedTx } from "@/lib/vault/pending";
import { deriveKey, type KeyContext, type UnlockedKey } from "@/lib/vault/session";
import { NATIVE, nonZeroBalances, usedLeaves, type VaultSnapshot } from "@/lib/vault/state";
import { isNative, knownToken, readTokenMeta, type TokenMeta } from "@/lib/vault/tokens";
import { buildTreeOffThread, percent } from "@/lib/vault/treeBuilder";
import { useNow, useSources, useTxFlow, type TxKind } from "./hooks";
import { ErrorLine, Field, HexValue, Panel, Row } from "./parts";

const c = vaultCopy;

export interface ActionContext {
  ctx: KeyContext;
  scope: string;
  snap: VaultSnapshot;
  canSign: boolean;
  refresh: () => Promise<void>;
  meta: Record<string, TokenMeta>;
}

const parseAddr = (s: string): Address | null => (/^0x[0-9a-fA-F]{40}$/.test(s.trim()) ? (s.trim() as Address) : null);

function TxProgress({ flow }: { flow: ReturnType<typeof useTxFlow> }) {
  if (!flow.active && !flow.error) return null;
  return (
    <div className="mt-4 rounded-field bg-peat p-4" data-testid="tx-progress" data-status={flow.status}>
      {flow.active && <Stepper steps={flow.steps} label={c.tx.steps} orientation="vertical" />}
      <ErrorLine>{flow.error}</ErrorLine>
    </div>
  );
}

function amountText(meta: TokenMeta | undefined, v: bigint) {
  return meta ? `${formatUnits(v, meta.decimals, { maxFraction: Math.min(meta.decimals, 8) })} ${meta.symbol}` : formatUnits(v, 0);
}

/** Keyed actions share this: digest from both RPCs and @sablehood/wots, byte-equal, then the signature. */
async function signedDigest(sources: ReturnType<typeof useSources>, req: DigestRequest): Promise<Hex> {
  const local = localDigest(req);
  const chain = await dualRead((s, b) => chainDigest(s.client, req, b), sources);
  return agreedDigest(local, chain);
}

function remember(scope: string, tx: Omit<SignedTx, "createdAt">) {
  recordSigned(localStorage, scope, { ...tx, createdAt: Date.now() });
}

// ---------------------------------------------------------------------------------------------------------

export function SetRootPanel({ a, unlocked }: { a: ActionContext; unlocked: UnlockedKey }) {
  const flow = useTxFlow(a.refresh);
  return (
    <Panel title={c.key.rootReady} lead={c.key.setRootLead} testId="set-root">
      <dl>
        <Row k={c.account.root}>
          <HexValue value={unlocked.tree.root} />
        </Row>
      </dl>
      <Button
        variant="primary"
        className="mt-4"
        disabled={!a.canSign || flow.busy || !flow.ready}
        data-testid="set-root-submit"
        onClick={() =>
          flow.run({
            kind: "setRoot",
            keyed: false,
            prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "setRoot", args: [unlocked.tree.root] }) }),
          })
        }
      >
        {c.key.setRoot}
      </Button>
      {!a.canSign && <p className="mt-2 text-xs text-lichen">{c.reads.signingOff}</p>}
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function DepositPanel({ a }: { a: ActionContext }) {
  const sources = useSources();
  const flow = useTxFlow(a.refresh);
  const [kind, setKind] = useState<"native" | "erc20">("native");
  const [tokenInput, setTokenInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [meta, setMeta] = useState<TokenMeta | null>(null);
  const [walletBal, setWalletBal] = useState<bigint | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const token = kind === "native" ? NATIVE : parseAddr(tokenInput);
  const hasRoot = a.snap.root.toLowerCase() !== `0x${"0".repeat(64)}`;

  useEffect(() => {
    let live = true;
    setMeta(null);
    setWalletBal(null);
    if (!token) return;
    const client = sources[0]!.client;
    void readTokenMeta(client, a.ctx.chainId, token, copy.portfolio.native)
      .then(async (m) => {
        const bal = isNative(token)
          ? await client.getBalance({ address: a.ctx.account })
          : await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a.ctx.account] });
        if (live) {
          setMeta(m);
          setWalletBal(bal);
        }
      })
      .catch(() => live && setMeta(null));
    return () => {
      live = false;
    };
  }, [a.ctx.account, a.ctx.chainId, sources, token, flow.busy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return setFormError(c.form.invalidAddress);
    if (!meta) return;
    const amount = parseUnits(amountInput, meta.decimals);
    if (!amount || amount <= 0n) return setFormError(c.form.invalidAmount);
    if (walletBal !== null && amount > walletBal) return setFormError(c.form.tooMuch);
    setFormError(null);
    if (isNative(token)) {
      await flow.run({
        kind: "deposit",
        keyed: false,
        prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "depositNative" }), value: amount }),
      });
      return;
    }
    const allowance = await sources[0]!.client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [a.ctx.account, a.ctx.vault] });
    if (allowance < amount) {
      const ok = await flow.run({
        kind: "approve",
        keyed: false,
        prepare: async () => ({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [a.ctx.vault, amount] }) }),
      });
      if (!ok) return;
    }
    await flow.run({
      kind: "deposit",
      keyed: false,
      prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "deposit", args: [token, amount] }) }),
    });
  };

  const known = token && !isNative(token) ? knownToken(a.ctx.chainId, token) : null;
  return (
    <Panel title={c.deposit.title} lead={c.deposit.lead} testId="deposit">
      {!hasRoot ? (
        <p className="text-lichen">{c.deposit.needRoot}</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1.5 text-sm text-lichen">{c.deposit.token}</legend>
            {(["native", "erc20"] as const).map((k) => (
              <label key={k} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-field border border-transparent bg-peat px-3 text-sm has-[:checked]:border-bone">
                <input type="radio" name="deposit-kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="accent-[var(--gild)]" />
                {k === "native" ? c.deposit.native(copy.portfolio.native) : c.deposit.erc20}
              </label>
            ))}
          </fieldset>
          {kind === "erc20" && <Field label={c.deposit.tokenAddress} value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} error={tokenInput && !token ? c.form.invalidAddress : null} />}
          {kind === "erc20" && token && (
            <div className="flex flex-col gap-2">
              {!known && <Callout tone="warn">{c.deposit.unknownToken}</Callout>}
              {known?.kind === "stock" && <Callout tone="info">{c.deposit.stock}</Callout>}
              <Callout tone="info">{c.deposit.rebasing}</Callout>
            </div>
          )}
          <Field
            label={c.deposit.amount}
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            hint={meta && walletBal !== null ? c.deposit.walletBalance(amountText(meta, walletBal)) : undefined}
            error={formError}
            data-testid="deposit-amount"
          />
          <Button type="submit" disabled={!a.canSign || flow.busy || !flow.ready || !meta} data-testid="deposit-submit">
            {c.deposit.submit}
          </Button>
        </form>
      )}
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function WithdrawPanel({ a, signer }: { a: ActionContext; signer: Signer | null }) {
  const sources = useSources();
  const flow = useTxFlow(a.refresh);
  const balances = nonZeroBalances(a.snap);
  const [token, setToken] = useState<Address | null>(balances[0]?.token ?? null);
  const [to, setTo] = useState<string>(a.ctx.account);
  const [amountInput, setAmountInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [nextLeaf, setNextLeaf] = useState<number | null>(null);
  const used = useMemo(() => usedLeaves(a.snap).used, [a.snap]);
  const bal = balances.find((b) => b.token === token);
  const meta = token ? a.meta[token.toLowerCase()] : undefined;

  useEffect(() => {
    if (!token && balances[0]) setToken(balances[0].token);
  }, [balances, token]);
  useEffect(() => {
    let live = true;
    if (signer) void signer.nextLeaf((l) => used.has(l)).then((l) => live && setNextLeaf(l)).catch(() => live && setNextLeaf(null));
    return () => {
      live = false;
    };
  }, [signer, used, flow.busy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!signer || !token || !bal || !meta) return;
    const dest = parseAddr(to);
    if (!dest) return setFormError(c.form.invalidAddress);
    const amount = parseUnits(amountInput, meta.decimals);
    if (!amount || amount <= 0n) return setFormError(c.form.invalidAmount);
    if (amount > bal.amount) return setFormError(c.form.tooMuch);
    setFormError(null);
    await flow.run({
      kind: "withdraw",
      keyed: true,
      prepare: async (signing) => {
        const leaf = await signer.nextLeaf((l) => used.has(l));
        const digest = await signedDigest(sources, { kind: "withdraw", chainId: a.ctx.chainId, vault: a.ctx.vault, account: a.ctx.account, root: a.snap.root, token, to: dest, amount, leaf });
        signing();
        const sig = await signer.signLeaf(leaf, digest);
        const data = encodeFunctionData({ abi: SableVaultAbi, functionName: "withdraw", args: [token, dest, amount, leaf, sig] });
        remember(a.scope, { root: a.snap.root, leaf, action: "withdraw", digest, to: a.ctx.vault, data, value: "0" });
        return {
          to: a.ctx.vault,
          data,
          afterSend: async (hash) => {
            markSent(localStorage, a.scope, a.snap.root, leaf, hash);
            await signer.markBroadcast(leaf, hash);
          },
        };
      },
    });
  };

  return (
    <Panel title={c.withdraw.title} lead={c.withdraw.lead} testId="withdraw">
      {!signer ? (
        <p className="text-lichen">{c.withdraw.needKey}</p>
      ) : balances.length === 0 ? (
        <p className="text-lichen">{c.withdraw.nothing}</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1.5 text-sm text-lichen">{c.deposit.token}</legend>
            {balances.map((b) => (
              <label key={b.token} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-field border border-transparent bg-peat px-3 text-sm has-[:checked]:border-bone">
                <input type="radio" name="withdraw-token" checked={token === b.token} onChange={() => setToken(b.token)} className="accent-[var(--gild)]" />
                <span className="tnum">{amountText(a.meta[b.token.toLowerCase()], b.amount)}</span>
              </label>
            ))}
          </fieldset>
          <Field label={c.withdraw.to} value={to} onChange={(e) => setTo(e.target.value)} data-testid="withdraw-to" />
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Field label={c.withdraw.amount} inputMode="decimal" value={amountInput} onChange={(e) => setAmountInput(e.target.value)} error={formError} data-testid="withdraw-amount" />
            </div>
            <Button size="lg" variant="ghost" onClick={() => bal && meta && setAmountInput(formatUnits(bal.amount, meta.decimals, { grouping: false }))}>
              {c.withdraw.max}
            </Button>
          </div>
          {nextLeaf !== null && <p className="text-sm text-lichen" data-testid="withdraw-leaf">{c.withdraw.leaf(nextLeaf)}</p>}
          <Button
            type="submit"
            // The screen's lime action once the hash key is unlocked, unless a pending exit needs cancelling first.
            variant={signer && a.snap.exitState !== EXIT_STATE.LOCKED && a.snap.exitState !== EXIT_STATE.OPEN ? "primary" : "secondary"}
            disabled={!a.canSign || flow.busy || !flow.ready || !meta}
            data-testid="withdraw-submit"
          >
            {c.withdraw.submit}
          </Button>
          {!a.canSign && <p className="text-xs text-lichen">{c.reads.signingOff}</p>}
        </form>
      )}
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function RotatePanel({
  a,
  unlocked,
  signer,
  ledger,
  record,
  onRotated,
}: {
  a: ActionContext;
  unlocked: UnlockedKey | null;
  signer: Signer | null;
  ledger: Ledger;
  record: KeyRecord | null;
  onRotated: (next: UnlockedKey, rec: KeyRecord) => void;
}) {
  const sources = useSources();
  const flow = useTxFlow(a.refresh);
  const [progress, setProgress] = useState<string | null>(null);
  const used = useMemo(() => usedLeaves(a.snap).used, [a.snap]);

  const rotate = async () => {
    if (!unlocked || !signer || !record) return;
    let next: UnlockedKey | null = null;
    await flow.run({
      kind: "rotate",
      keyed: true,
      prepare: async (signing) => {
        next = await deriveKey(unlocked.master, a.ctx, unlocked.epoch + 1, buildTreeOffThread, (d, t) => setProgress(c.key.building(percent(d, t))));
        setProgress(null);
        const n = next;
        const newSigner = createSigner({ tree: n.tree, skSeed: n.seeds.skSeed, ledger });
        const oldLeaf = await signer.nextLeaf((l) => used.has(l));
        const newLeaf = await newSigner.nextLeaf(() => false);
        const digest = await signedDigest(sources, { kind: "rotate", chainId: a.ctx.chainId, vault: a.ctx.vault, account: a.ctx.account, oldRoot: a.snap.root, newRoot: n.tree.root });
        signing();
        const oldSig = await signer.signLeaf(oldLeaf, digest);
        const newSig = await newSigner.signLeaf(newLeaf, digest);
        const data = encodeFunctionData({ abi: SableVaultAbi, functionName: "rotateRoot", args: [n.tree.root, oldLeaf, oldSig, newLeaf, newSig] });
        remember(a.scope, { root: a.snap.root, leaf: oldLeaf, action: "rotate", digest, to: a.ctx.vault, data, value: "0" });
        return {
          to: a.ctx.vault,
          data,
          afterSend: async (hash) => {
            markSent(localStorage, a.scope, a.snap.root, oldLeaf, hash);
            await signer.markBroadcast(oldLeaf, hash);
            await newSigner.markBroadcast(newLeaf, hash);
          },
        };
      },
      onConfirmed: () => {
        if (!next) return;
        const rec = saveKey(localStorage, a.scope, { backup: record.backup, epoch: next.epoch, root: next.tree.root });
        onRotated(next, rec);
      },
    });
    setProgress(null);
  };

  return (
    <Panel title={c.rotate.title} lead={c.rotate.lead} testId="rotate">
      {!unlocked || !signer ? (
        <p className="text-lichen">{c.rotate.needKey}</p>
      ) : (
        <>
          <p className="text-sm text-lichen">{c.rotate.epoch(unlocked.epoch + 1)}</p>
          <Button className="mt-3" onClick={rotate} disabled={!a.canSign || flow.busy || !flow.ready} data-testid="rotate-submit">
            {c.rotate.submit}
          </Button>
          {progress && <p className="mt-2 text-sm text-lichen" role="status">{progress}</p>}
        </>
      )}
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function ExitPanel({ a, readAtMs, signer }: { a: ActionContext; readAtMs: number; signer: Signer | null }) {
  const sources = useSources();
  const flow = useTxFlow(a.refresh);
  const nowMs = useNow();
  const [to, setTo] = useState<string>(a.ctx.account);
  const [ack, setAck] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const used = useMemo(() => usedLeaves(a.snap).used, [a.snap]);
  const now = chainNow(a.snap.blockTimestamp, readAtMs, nowMs);
  const state = exitStateAt(a.snap.exit, now);
  const pending = state === EXIT_STATE.LOCKED || state === EXIT_STATE.OPEN;

  const request = async (e: FormEvent) => {
    e.preventDefault();
    const dest = parseAddr(to);
    if (!dest) return setFormError(c.form.invalidAddress);
    setFormError(null);
    await flow.run({
      kind: "requestExit",
      keyed: false,
      prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "requestExit", args: [dest] }) }),
      onConfirmed: () => setAck(false),
    });
  };

  const cancel = async () => {
    if (!signer) return;
    const nonce = a.snap.exit.nonce;
    await flow.run({
      kind: "cancelExit",
      keyed: true,
      prepare: async (signing) => {
        const leaf = await signer.nextLeaf((l) => used.has(l));
        const digest = await signedDigest(sources, { kind: "cancel", chainId: a.ctx.chainId, vault: a.ctx.vault, account: a.ctx.account, root: a.snap.root, nonce });
        signing();
        const sig = await signer.signLeaf(leaf, digest);
        const data = encodeFunctionData({ abi: SableVaultAbi, functionName: "cancelExit", args: [a.ctx.account, nonce, leaf, sig] });
        remember(a.scope, { root: a.snap.root, leaf, action: "cancel", digest, to: a.ctx.vault, data, value: "0" });
        return {
          to: a.ctx.vault,
          data,
          afterSend: async (hash) => {
            markSent(localStorage, a.scope, a.snap.root, leaf, hash);
            await signer.markBroadcast(leaf, hash);
          },
        };
      },
    });
  };

  const execute = () =>
    flow.run({
      kind: "executeExit",
      keyed: false,
      prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "executeExit" }) }),
      onConfirmed: () => setAck(false),
    });

  const label = state === EXIT_STATE.LOCKED ? c.exit.locked : state === EXIT_STATE.OPEN ? c.exit.open : state === EXIT_STATE.EXPIRED ? c.exit.expired : c.exit.none;
  return (
    <Panel title={c.exit.title} lead={c.exit.lead} testId="exit" aside={<span className="type-label text-lichen" data-testid="exit-state" data-state={state}>{label}</span>}>
      {pending && (
        <Callout tone={state === EXIT_STATE.OPEN ? "danger" : "warn"} title={label}>
          {c.exit.alarm}
        </Callout>
      )}
      {pending && (
        <dl className="mt-4">
          <Row k={c.exit.to}>
            <HexValue value={a.snap.exit.to} />
          </Row>
          <Row k={c.exit.nonce}>{a.snap.exit.nonce.toString()}</Row>
          {state === EXIT_STATE.LOCKED && (
            <Row k={c.exit.unlocksIn} testId="exit-unlocks-in">
              <span className="font-semibold text-lamp tnum">{formatCountdown(countdown(a.snap.exit.unlockAt, now))}</span>
              <span className="ml-2 text-xs text-lichen">{formatChainTime(a.snap.exit.unlockAt)}</span>
            </Row>
          )}
          <Row k={c.exit.expiresIn} testId="exit-expires-in">
            <span className="font-semibold text-bone tnum">{formatCountdown(countdown(a.snap.exit.expiresAt, now))}</span>
            <span className="ml-2 text-xs text-lichen">{formatChainTime(a.snap.exit.expiresAt)}</span>
          </Row>
        </dl>
      )}
      <div className="mt-4 flex flex-col gap-4">
        {pending && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={cancel} disabled={!signer || !a.canSign || flow.busy || !flow.ready} data-testid="exit-cancel">
                {c.exit.cancel}
              </Button>
              {state === EXIT_STATE.OPEN && (
                <Button variant="danger" onClick={execute} disabled={!ack || !a.canSign || flow.busy || !flow.ready} data-testid="exit-execute">
                  {c.exit.execute}
                </Button>
              )}
            </div>
            {!signer && <p className="text-xs text-lichen">{c.withdraw.needKey}</p>}
            <p className="text-xs text-lichen">{c.exit.advice}</p>
            {state === EXIT_STATE.OPEN && (
              <label className="flex items-start gap-2 text-sm text-lichen">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1 accent-[var(--ember)]" data-testid="exit-execute-ack" />
                {c.exit.executeConfirm}
              </label>
            )}
          </div>
        )}
        {state !== EXIT_STATE.OPEN && (
          <form onSubmit={request} className="flex flex-col gap-3">
            <Field label={c.exit.to} value={to} onChange={(e) => setTo(e.target.value)} error={formError} data-testid="exit-to" />
            <label className="flex items-start gap-2 text-sm text-lichen">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1 accent-[var(--gild)]" data-testid="exit-request-ack" />
              {c.exit.requestConfirm}
            </label>
            <Button type="submit" disabled={!ack || !a.canSign || flow.busy || !flow.ready} data-testid="exit-request">
              {pending ? c.exit.requestAgain : c.exit.request}
            </Button>
          </form>
        )}
      </div>
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function ClosedPanel({ a }: { a: ActionContext }) {
  const flow = useTxFlow(a.refresh);
  const [to, setTo] = useState<string>(a.ctx.account);
  const left = nonZeroBalances(a.snap);
  const dest = parseAddr(to);
  return (
    <Panel title={c.closed.title} lead={c.closed.body} testId="closed">
      {left.length === 0 ? (
        <p className="text-lichen" data-testid="closed-empty">{c.closed.nothingLeft}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <Callout tone="warn">{c.closed.leftover}</Callout>
          <Field label={c.closed.claimTo} value={to} onChange={(e) => setTo(e.target.value)} error={to && !dest ? c.form.invalidAddress : null} />
          <ul className="flex flex-col gap-2">
            {left.map((b) => (
              <li key={b.token} className="flex items-center justify-between gap-3 rounded-field bg-peat px-4 py-3">
                <span className="tnum">{amountText(a.meta[b.token.toLowerCase()], b.amount)}</span>
                <Button
                  size="sm"
                  disabled={!dest || !a.canSign || flow.busy || !flow.ready}
                  onClick={() =>
                    dest &&
                    flow.run({
                      kind: "claimClosed",
                      keyed: false,
                      prepare: async () => ({ to: a.ctx.vault, data: encodeFunctionData({ abi: SableVaultAbi, functionName: "claimClosed", args: [b.token, dest] }) }),
                    })
                  }
                >
                  {c.closed.claim}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

const resendKind: Record<SignedAction, TxKind> = { withdraw: "withdraw", rotate: "rotate", cancel: "cancelExit" };

export function SignedTray({ a }: { a: ActionContext }) {
  const flow = useTxFlow(a.refresh);
  const used = useMemo(() => usedLeaves(a.snap).used, [a.snap]);
  const items = useMemo(
    () => unconfirmed(localStorage, a.scope, (root, leaf) => root.toLowerCase() !== a.snap.root.toLowerCase() || used.has(leaf)),
    // flow.busy: re-read after a resend
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a.scope, a.snap, used, flow.busy],
  );
  if (items.length === 0) return null;
  return (
    <Panel title={c.tray.title} lead={c.tray.lead} testId="signed-tray">
      <ul className="flex flex-col divide-y divide-seam border-y border-seam">
        {items.map((t) => (
          <li key={`${t.root}:${t.leaf}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="flex items-start gap-2.5 text-sm">
              <StatusDot tone="lamp" className="mt-[0.45em]" />
              <span>
              <span className="text-bone">{c.tray.action[t.action]}</span>, <span className="text-lichen tnum">{c.tray.leaf(t.leaf)}</span>
              <span className="block text-xs text-lichen">{t.txHash ? c.tray.sent(shortAddress(t.txHash, 8, 6)) : c.tray.notSent}</span>
              </span>
            </span>
            <Button
              size="sm"
              disabled={!a.canSign || flow.busy || !flow.ready}
              data-testid="tray-resend"
              onClick={() =>
                flow.run({
                  kind: resendKind[t.action],
                  keyed: false,
                  prepare: async () => ({ to: t.to, data: t.data, value: BigInt(t.value), afterSend: (hash) => markSent(localStorage, a.scope, t.root, t.leaf, hash) }),
                })
              }
            >
              {c.tray.resend}
            </Button>
          </li>
        ))}
      </ul>
      <TxProgress flow={flow} />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function DirectoryPanel({ a, keys }: { a: ActionContext; keys: Address }) {
  const sources = useSources();
  const flow = useTxFlow(a.refresh);
  const [published, setPublished] = useState<Hex | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void sources[0]!.client
      .readContract({ address: keys, abi: SableKeysAbi, functionName: "latestAnnounced", args: [a.ctx.account] })
      .then((r) => live && setPublished(r))
      .catch(() => live && setPublished(null));
    return () => {
      live = false;
    };
  }, [a.ctx.account, keys, sources, flow.busy]);
  const zero = `0x${"0".repeat(64)}`;
  const status =
    published === undefined || published === null ? null : published === zero ? c.directory.none : published.toLowerCase() === a.snap.root.toLowerCase() ? c.directory.announced : c.directory.stale;
  return (
    <Panel title={c.directory.title} lead={c.directory.lead} testId="directory">
      {status && <p className="text-sm text-lichen">{status}</p>}
      <Button
        size="sm"
        className="mt-3"
        disabled={!a.canSign || flow.busy || !flow.ready || status === c.directory.announced}
        onClick={() =>
          flow.run({
            kind: "announce",
            keyed: false,
            prepare: async () => ({ to: keys, data: encodeFunctionData({ abi: SableKeysAbi, functionName: "announce", args: [a.snap.root] }) }),
          })
        }
      >
        {c.directory.announce}
      </Button>
      <TxProgress flow={flow} />
    </Panel>
  );
}

