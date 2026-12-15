"use client";

import { useRef, useState, type FormEvent } from "react";
import type { Hex } from "viem";
import { mnemonic, type Backup } from "@sablehood/wots";
import { vaultCopy } from "@/config";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { backupFileName, backupMatches, parseBackupText, saveKey, type KeyRecord } from "@/lib/vault/keystore";
import { decryptMaster, deriveKey, encryptMaster, findEpoch, masterFromMnemonic, type KeyContext, type UnlockedKey } from "@/lib/vault/session";
import { buildTreeOffThread, percent } from "@/lib/vault/treeBuilder";
import { AreaField, ErrorLine, Field, Panel } from "./parts";

const k = vaultCopy.key;
const MIN_PASSWORD = 10;

type Mode = "menu" | "create-show" | "create-check" | "restore" | "import" | "password";

export interface KeyPanelProps {
  ctx: KeyContext;
  scope: string;
  /** rootOf(account) on chain, or null when the account has no root yet. */
  onChainRoot: Hex | null;
  record: KeyRecord | null;
  /** `restored` is true when the key came from the phrase or a backup file for a root already on chain. */
  onUnlocked: (key: UnlockedKey, record: KeyRecord, restored: boolean) => void | Promise<void>;
}

/** Create, restore, import or unlock the one-time key tree. Secrets stay in memory; only the encrypted backup is stored. */
export function KeyPanel({ ctx, scope, onChainRoot, record, onUnlocked }: KeyPanelProps) {
  const [mode, setMode] = useState<Mode>("menu");
  const [phrase, setPhrase] = useState("");
  const [checkIndex, setCheckIndex] = useState(1);
  const [checkWord, setCheckWord] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const master = useRef<Uint8Array | null>(null);
  const imported = useRef<Backup | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const recordMatches = !!record && (onChainRoot ? record.root === onChainRoot.toLowerCase() : true);
  const needNewPassword = !imported.current;

  const reset = () => {
    master.current?.fill(0);
    master.current = null;
    imported.current = null;
    setPhrase("");
    setCheckWord("");
    setPassword("");
    setPassword2("");
    setError(null);
    setProgress(null);
    setMode("menu");
  };

  const onProgress = (done: number, total: number) => setProgress(k.building(percent(done, total)));

  /** Derives the right epoch for this account, then stores the encrypted backup. */
  const finish = async (m: Uint8Array, backup: Backup) => {
    let key: UnlockedKey | null;
    if (onChainRoot) {
      key = await findEpoch(m, ctx, onChainRoot, buildTreeOffThread, { onEpoch: (e) => setProgress(k.searching(e)), onProgress });
      if (!key) throw new Error(k.noMatch);
    } else {
      key = await deriveKey(m, ctx, 0, buildTreeOffThread, onProgress);
    }
    const rec = saveKey(localStorage, scope, { backup, epoch: key.epoch, root: key.tree.root });
    await onUnlocked(key, rec, !!onChainRoot);
    master.current = null;
    reset();
  };

  const startCreate = () => {
    const p = mnemonic.generate();
    setPhrase(p);
    setCheckIndex(1 + (crypto.getRandomValues(new Uint8Array(1))[0]! % 24));
    setMode("create-show");
  };

  const submitCheck = (e: FormEvent) => {
    e.preventDefault();
    const words = phrase.split(" ");
    if (checkWord.trim().toLowerCase() !== words[checkIndex - 1]) {
      setError(k.phraseWrong);
      return;
    }
    setError(null);
    master.current = masterFromMnemonic(phrase);
    setPhrase("");
    setMode("password");
  };

  const submitRestore = (e: FormEvent) => {
    e.preventDefault();
    try {
      master.current = masterFromMnemonic(phrase);
    } catch {
      setError(k.phraseInvalid);
      return;
    }
    setError(null);
    setPhrase("");
    setMode("password");
  };

  const submitImport = async (e: FormEvent) => {
    e.preventDefault();
    const f = fileRef.current?.files?.[0];
    const b = f ? parseBackupText(await f.text()) : null;
    if (!b) return setError(k.fileInvalid);
    if (!backupMatches(b, ctx.chainId, ctx.vault, ctx.account)) return setError(k.fileOther);
    imported.current = b;
    setError(null);
    setMode("password");
  };

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (needNewPassword) {
      if (password.length < MIN_PASSWORD) return setError(k.passwordShort);
      if (password !== password2) return setError(k.passwordMismatch);
    }
    setError(null);
    setBusy(true);
    try {
      setProgress(k.deriving);
      if (imported.current) {
        let m: Uint8Array;
        try {
          m = await decryptMaster(imported.current, password);
        } catch {
          throw new Error(k.wrongPassword);
        }
        await finish(m, imported.current);
      } else if (master.current) {
        const backup = await encryptMaster(master.current, password, ctx);
        await finish(master.current, backup);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setProgress(null);
    } finally {
      setBusy(false);
    }
  };

  const submitUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!record) return;
    setBusy(true);
    setError(null);
    try {
      setProgress(k.deriving);
      let m: Uint8Array;
      try {
        m = await decryptMaster(record.backup, password);
      } catch {
        throw new Error(k.wrongPassword);
      }
      const key = await deriveKey(m, ctx, record.epoch, buildTreeOffThread, onProgress);
      if (key.tree.root !== record.root) throw new Error(k.wrongPassword);
      await onUnlocked(key, record, false);
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setProgress(null);
    } finally {
      setBusy(false);
    }
  };

  if (mode === "menu" && recordMatches) {
    return (
      <Panel title={k.title} lead={k.stored} testId="key-panel">
        <form onSubmit={submitUnlock} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label={k.password} type="password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} data-testid="unlock-password" />
          </div>
          <Button type="submit" variant="primary" size="lg" disabled={busy || password.length === 0} data-testid="unlock-submit">
            {k.unlock}
          </Button>
        </form>
        {progress && <p className="mt-3 text-sm text-ash" role="status">{progress}</p>}
        <p className="mt-4 text-xs text-ash">{k.where}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => setMode("restore")}>
            {k.restore}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("import")}>
            {k.importFile}
          </Button>
        </div>
      </Panel>
    );
  }

  return (
    <Panel title={k.title} lead={k.lead} testId="key-panel">
      {mode === "menu" && (
        <div className="flex flex-col gap-4">
          {record && !recordMatches && <Callout tone="warn">{vaultCopy.account.keyOtherRoot}</Callout>}
          <div className="flex flex-wrap gap-2">
            {!onChainRoot && (
              <Button variant="primary" onClick={startCreate} data-testid="key-create">
                {k.create}
              </Button>
            )}
            <Button onClick={() => setMode("restore")} data-testid="key-restore">
              {k.restore}
            </Button>
            <Button onClick={() => setMode("import")} data-testid="key-import">
              {k.importFile}
            </Button>
          </div>
          <p className="text-xs text-ash">{k.where}</p>
        </div>
      )}

      {mode === "create-show" && (
        <div className="flex flex-col gap-4">
          <Callout tone="warn" title={k.phraseTitle}>
            {k.phraseLead}
          </Callout>
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4" data-testid="phrase-words">
            {phrase.split(" ").map((w, i) => (
              <li key={i} className="flex items-baseline gap-2 rounded-lg border border-transparent bg-stone/70 px-3 py-2 font-mono text-sm">
                <span className="w-5 text-right text-xs text-ash tnum">{i + 1}</span>
                <span className="text-bone">{w}</span>
              </li>
            ))}
          </ol>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => setMode("create-check")} data-testid="phrase-continue">
              {k.continue}
            </Button>
            <Button variant="ghost" onClick={reset}>
              {k.cancel}
            </Button>
          </div>
        </div>
      )}

      {mode === "create-check" && (
        <form onSubmit={submitCheck} className="flex flex-col gap-3">
          <Field label={k.phraseCheck(checkIndex)} value={checkWord} onChange={(e) => setCheckWord(e.target.value)} error={error} data-testid="phrase-check" data-index={checkIndex} />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" data-testid="phrase-check-submit">
              {k.continue}
            </Button>
            <Button variant="ghost" onClick={reset}>
              {k.cancel}
            </Button>
          </div>
        </form>
      )}

      {mode === "restore" && (
        <form onSubmit={submitRestore} className="flex flex-col gap-3">
          <AreaField label={k.phraseInput} value={phrase} onChange={(e) => setPhrase(e.target.value)} error={error} rows={3} data-testid="restore-phrase" />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" data-testid="restore-submit">
              {k.continue}
            </Button>
            <Button variant="ghost" onClick={reset}>
              {k.cancel}
            </Button>
          </div>
        </form>
      )}

      {mode === "import" && (
        <form onSubmit={submitImport} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm text-ash">
            {k.filePick}
            <input ref={fileRef} type="file" accept="application/json,.json" onChange={() => setError(null)} className="text-sm text-bone file:mr-3 file:rounded-lg file:border file:border-seam file:bg-stone file:px-3 file:py-2 file:text-bone" data-testid="import-file" />
          </label>
          <ErrorLine>{error}</ErrorLine>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" data-testid="import-submit">
              {k.continue}
            </Button>
            <Button variant="ghost" onClick={reset}>
              {k.cancel}
            </Button>
          </div>
        </form>
      )}

      {mode === "password" && (
        <form onSubmit={submitPassword} className="flex flex-col gap-3">
          <Field label={k.password} hint={k.passwordHint} type="password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="key-password" />
          {needNewPassword && <Field label={k.passwordRepeat} type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} data-testid="key-password2" />}
          <ErrorLine>{error}</ErrorLine>
          {progress && (
            <p className="text-sm text-ash" role="status" data-testid="key-progress">
              {progress}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={busy} data-testid="key-password-submit">
              {k.continue}
            </Button>
            <Button variant="ghost" onClick={reset} disabled={busy}>
              {k.cancel}
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

/** Download the stored (encrypted) backup as a file. */
export function downloadBackup(record: KeyRecord) {
  const blob = new Blob([JSON.stringify(record.backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = backupFileName(record.backup, record.epoch);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
