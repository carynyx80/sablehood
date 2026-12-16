"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import { useAccount, useSwitchChain } from "wagmi";
import { IndexedDbLedger, createSigner, retireForRestore, type Signer } from "@sablehood/wots";
import { vaultCopy } from "@/config";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { KeyMeter } from "@/components/ui/KeyMeter";
import { useSound } from "@/components/providers/SoundProvider";
import { canSign } from "@/lib/dualRead";
import type { Deployment } from "@/lib/deployments";
import { activeChainConfig } from "@/lib/chains";
import { formatInteger, formatUnits } from "@/lib/format";
import { resolveContracts, storageScope } from "@/lib/vault/contracts";
import { EXIT_STATE } from "@/lib/vault/exit";
import { loadKey, removeKey, type KeyRecord } from "@/lib/vault/keystore";
import { wipe, type UnlockedKey } from "@/lib/vault/session";
import { hasRoot, usedLeaves, type VaultSnapshot } from "@/lib/vault/state";
import { ClosedPanel, DepositPanel, DirectoryPanel, ExitPanel, RotatePanel, SetRootPanel, SignedTray, WithdrawPanel, type ActionContext } from "./Actions";
import { KeyPanel, downloadBackup } from "./KeyPanel";
import { useSources, useVaultSnapshot } from "./hooks";
import { HexValue, Panel, ReadStatus, Row } from "./parts";
import { useTokenMeta } from "./useTokens";
import { VaultIntro } from "./VaultIntro";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const VAULT_CONTRACTS = ["SableVault", "WotsVerifier", "SableKeys"];

export interface VaultWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
  /** False where another connect button already leads the screen. */
  connectAction?: boolean;
}

const c = vaultCopy;

/** Live vault (Appendix Q12.1 flows) against the deployed SableVault. Every chain read is a dual read. */
export function VaultWorkspace({ deployment, connectAction = true }: VaultWorkspaceProps) {
  const { addresses, missing } = resolveContracts(deployment, VAULT_CONTRACTS);
  if (missing.length > 0 || !addresses.SableVault || !addresses.SableKeys) return <NotDeployed contracts={VAULT_CONTRACTS} />;
  return <VaultConnected vault={addresses.SableVault} keys={addresses.SableKeys} connectAction={connectAction} />;
}

function VaultConnected({ vault, keys, connectAction }: { vault: Address; keys: Address; connectAction: boolean }) {
  const { address, chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  if (!isConnected || !address) {
    return <VaultIntro action={connectAction} />;
  }
  if (chainId !== activeChainConfig.id) {
    return (
      <div className="card flex flex-col items-start gap-4 p-5 md:p-6">
        <p className="type-body text-lichen">{c.wallet.wrongChain(activeChainConfig.name)}</p>
        <Button variant="primary" disabled={isPending} onClick={() => switchChain({ chainId: activeChainConfig.id })}>
          {c.wallet.switch}
        </Button>
      </div>
    );
  }
  return <VaultAccount key={address} vault={vault} keys={keys} account={address} />;
}

function VaultAccount({ vault, keys, account }: { vault: Address; keys: Address; account: Address }) {
  const sources = useSources();
  const snap = useVaultSnapshot(vault, account);
  const ctx = useMemo(() => ({ chainId: activeChainConfig.id, vault, account }), [vault, account]);
  const scope = storageScope(ctx.chainId, vault, account);
  const ledger = useMemo(() => new IndexedDbLedger(), []);
  const [record, setRecord] = useState<KeyRecord | null>(null);
  const [unlocked, setUnlocked] = useState<UnlockedKey | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [localCount, setLocalCount] = useState<number | null>(null);
  const alarm = useSound("alarm");
  const alarmed = useRef<bigint | null>(null);

  useEffect(() => setRecord(loadKey(localStorage, scope)), [scope]);
  // The master secret is overwritten when the page is left.
  const held = useRef<UnlockedKey | null>(null);
  held.current = unlocked;
  useEffect(() => () => wipe(held.current), []);

  const result = snap.result;
  const value: VaultSnapshot | null = result && (result.status === "agree" || result.status === "single") ? result.value : null;
  const signOk = !!result && canSign(result);
  const tokens = useMemo(() => value?.balances.map((b) => b.token) ?? [], [value]);
  const meta = useTokenMeta(tokens);
  const leaves = useMemo(() => (value ? usedLeaves(value) : null), [value]);

  const signer: Signer | null = useMemo(() => {
    if (!unlocked || !value || unlocked.tree.root !== value.root.toLowerCase()) return null;
    return createSigner({ tree: unlocked.tree, skSeed: unlocked.seeds.skSeed, ledger });
  }, [ledger, unlocked, value]);

  useEffect(() => {
    let live = true;
    if (value && hasRoot(value)) void ledger.list(value.root).then((l) => live && setLocalCount(l.length)).catch(() => live && setLocalCount(null));
    return () => {
      live = false;
    };
  }, [ledger, value, signer]);

  // Pending-exit alarm: once per exit nonce.
  useEffect(() => {
    if (!value) return;
    const pending = value.exitState === EXIT_STATE.LOCKED || value.exitState === EXIT_STATE.OPEN;
    if (pending && alarmed.current !== value.exit.nonce) {
      alarmed.current = value.exit.nonce;
      alarm();
    }
  }, [alarm, value]);

  const onUnlocked = useCallback(
    async (key: UnlockedKey, rec: KeyRecord, restored: boolean) => {
      // Restore rule (Q5.9): restoring onto a device with no ledger for this root retires every leaf up to the
      // highest used on chain + 16.
      if (restored && value && hasRoot(value) && key.tree.root === value.root.toLowerCase()) {
        const existing = await ledger.list(value.root);
        if (existing.length === 0) {
          const n = await retireForRestore(ledger, key.tree.root, usedLeaves(value).highest);
          setNote(c.key.restored(n));
        }
      }
      wipe(held.current === key ? null : held.current);
      setRecord(rec);
      setUnlocked(key);
    },
    [ledger, value],
  );

  const lock = () => {
    wipe(unlocked);
    setUnlocked(null);
  };

  const a: ActionContext | null = value ? { ctx, scope, snap: value, canSign: signOk, refresh: snap.refresh, meta } : null;
  const rootSet = value ? hasRoot(value) : false;
  const keyState = unlocked && value && unlocked.tree.root === value.root.toLowerCase() ? c.account.keyUnlocked : record && value && record.root === value.root.toLowerCase() ? c.account.keyLocked : record && rootSet ? c.account.keyOtherRoot : c.account.keyMissing;

  return (
    <div className="grid gap-6" data-testid="vault-live">
      <ReadStatus result={result} onRefresh={() => void snap.refresh()} busy={snap.loading} sourceCount={sources.length} />
      {!value ? null : value.closed ? (
        a && <ClosedPanel a={a} />
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-12 [&>*]:min-w-0">
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
            <Panel
              title={c.account.title}
              testId="account"
              aside={
                <Badge tone={value.closed ? "ember" : "frost"} dot>
                  {value.closed ? c.account.closed : c.account.open}
                </Badge>
              }
            >
              <dl>
                <Row k={c.account.root} testId="account-root">
                  {rootSet ? <HexValue value={value.root} /> : <span className="text-lichen">{c.account.noRoot}</span>}
                </Row>
                <Row k={c.account.keyOnDevice} testId="account-key">
                  <span className="flex flex-wrap items-center gap-2">
                    {keyState}
                    {unlocked && (
                      <Button size="sm" variant="ghost" onClick={lock} data-testid="key-lock">
                        {c.key.lock}
                      </Button>
                    )}
                    {record && (
                      <Button size="sm" variant="ghost" onClick={() => downloadBackup(record)} data-testid="key-download">
                        {c.key.download}
                      </Button>
                    )}
                    {record && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (!window.confirm(c.key.forgetConfirm)) return;
                          removeKey(localStorage, scope);
                          lock();
                          setRecord(null);
                        }}
                      >
                        {c.key.forget}
                      </Button>
                    )}
                  </span>
                </Row>
                <Row k={c.account.balances} testId="account-balances">
                  {value.balances.length === 0 ? (
                    <span className="text-lichen">{c.account.noBalances}</span>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {value.balances.map((b) => {
                        const m = meta[b.token.toLowerCase()];
                        return (
                          <li key={b.token} className="type-figure" data-testid="balance-row">
                            {m ? `${formatUnits(b.amount, m.decimals, { maxFraction: Math.min(8, m.decimals) })} ${m.symbol}` : formatInteger(b.amount)}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Row>
                <Row k={c.account.verifier}>
                  <HexValue value={value.verifier} />
                </Row>
              </dl>
            </Panel>
            {note && <Callout tone="warn">{note}</Callout>}
            {a && <SignedTray a={a} />}
            {a && !rootSet && unlocked && <SetRootPanel a={a} unlocked={unlocked} />}
            {a && !(unlocked && (!rootSet || unlocked.tree.root === value.root.toLowerCase())) && (
              <KeyPanel ctx={ctx} scope={scope} onChainRoot={rootSet ? value.root : null} record={record} onUnlocked={onUnlocked} />
            )}
            {a && rootSet && <WithdrawPanel a={a} signer={signer} />}
            {a && rootSet && <DepositPanel a={a} />}
          </div>
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
            {rootSet && leaves && (
              <Panel title={c.leaves.title} testId="key-meter">
                <KeyMeter used={leaves.used} recent={leaves.highest} />
                <p className="type-small mt-3 text-lichen" data-testid="key-meter-recent">
                  {leaves.highest === null ? c.leaves.none : c.leaves.recent(leaves.highest)}
                </p>
                {localCount !== null && localCount > 0 && <p className="mt-1 text-xs text-lichen">{c.leaves.local(localCount)}</p>}
              </Panel>
            )}
            {a && rootSet && <ExitPanel a={a} readAtMs={snap.readAtMs} signer={signer} />}
            {a && rootSet && <RotatePanel a={a} unlocked={signer ? unlocked : null} signer={signer} ledger={ledger} record={record} onRotated={(next, rec) => {
              setRecord(rec);
              setUnlocked(next);
            }} />}
            {a && rootSet && <DirectoryPanel a={a} keys={keys} />}
          </div>
        </div>
      )}
    </div>
  );
}
