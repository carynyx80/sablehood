"use client";

import { SablePoolAbi } from "@sablehood/abi";
import { useMemo, useState } from "react";
import { erc20Abi } from "viem";
import { useAccount } from "wagmi";
import { perpsCopy } from "@/config";
import { WalletButton } from "@/components/shell/WalletButton";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { ReadStatus, Field, Stat, parseInteger } from "@/features/trade/parts";
import type { Deployment } from "@/lib/deployments";
import { formatDuration, formatInteger, formatSats, formatUnits } from "@/lib/format";
import { collateralMatches, poolAddresses, POOL_CONTRACT_NAMES, type Address, type PoolAddresses } from "@/lib/perps/addresses";
import { ratioPct, signedSats } from "@/lib/perps/format";
import { canSign, useDualRead, useTx, valueOf } from "@/lib/perps/hooks";
import { readPool, readPoolAccount, type PoolSnapshot, type PoolAccountSnapshot } from "@/lib/perps/reads";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const POOL_CONTRACTS = [...POOL_CONTRACT_NAMES];

export interface PoolWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

const c = perpsCopy.pool;

/** NAV, utilisation and realised history from SablePool, plus deposit and the withdrawal queue. */
export function PoolWorkspace({ deployment }: PoolWorkspaceProps) {
  const a = useMemo(() => poolAddresses(deployment), [deployment]);
  if (!a) return <NotDeployed contracts={POOL_CONTRACTS} />;
  return <PoolLive a={a} />;
}

/** Sats value of `shares` at the pool's NAV (same rounding as SablePool.convertToAssets). */
export function sharesToSats(p: Pick<PoolSnapshot, "nav" | "totalSupply">, shares: bigint): bigint {
  return (shares * (p.nav + 1n)) / (p.totalSupply + 1n);
}

function PoolLive({ a }: { a: PoolAddresses }) {
  const { address } = useAccount();
  const pool = useDualRead(["pool", a.pool], (cl, b) => readPool(cl, a, b));
  const p = valueOf(pool.data);
  const acct = useDualRead(
    ["pool-account", a.pool, address ?? "", p?.sats ?? ""],
    (cl, b) => readPoolAccount(cl, a, p!.sats, address as Address, b),
    !!address && !!p,
  );
  const me = valueOf(acct.data);
  const sameCollateral = collateralMatches(a.collateral, p?.sats);
  const signOk = canSign(pool.data) && canSign(acct.data) && sameCollateral;

  return (
    <div className="flex flex-col gap-6" data-testid="pool-workspace">
      <Callout tone="info" title={c.counterparty}>
        {c.counterpartyBody}
      </Callout>
      <ReadStatus r={pool.data} testId="pool-read" />
      {!sameCollateral && p && a.collateral && <Callout tone="danger">{perpsCopy.margin.collateralMismatch(p.sats, a.collateral)}</Callout>}
      {p && (
        <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
          <PoolStats p={p} />
          <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="pool-you">
            <h2 id="pool-you" className="font-display text-2xl text-bone">
              {c.yours()}
            </h2>
            {!address ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-lichen">{c.connect}</p>
                <WalletButton />
              </div>
            ) : (
              <>
                <ReadStatus r={acct.data} testId="pool-account-read" />
                {me && <PoolActions a={a} p={p} me={me} owner={address} signOk={signOk} />}
              </>
            )}
          </section>
        </div>
      )}
      {p && <PoolHistory p={p} />}
    </div>
  );
}

function PoolStats({ p }: { p: PoolSnapshot }) {
  const perShare = p.totalSupply === 0n ? null : (p.nav * 10n ** BigInt(p.decimals) * 10n ** 8n) / p.totalSupply;
  return (
    <section className="card grid grid-cols-2 gap-5 p-5 md:p-6 sm:grid-cols-3" aria-label={c.nav} data-testid="pool-stats">
      <Stat label={c.nav} value={formatSats(p.nav)} testId="pool-nav" />
      <Stat
        label={c.navPerShare()}
        value={perShare === null ? "–" : formatUnits(perShare, 8, { maxFraction: 8 })}
        testId="pool-nav-per-share"
      />
      <Stat label={c.supply()} value={formatUnits(p.totalSupply, p.decimals, { maxFraction: 8 })} />
      <Stat label={c.assets} value={formatSats(p.totalAssets)} testId="pool-assets" />
      <Stat label={c.reserved} value={formatSats(p.reserved)} testId="pool-reserved" />
      <Stat label={c.free} value={formatSats(p.freeAssets)} />
      <Stat
        label={c.utilisation}
        value={ratioPct(p.reserved, p.totalAssets)}
        sub={c.utilisationCap(ratioPct(p.maxUtilisationBps, 10_000n))}
        testId="pool-utilisation"
      />
      <Stat label={c.insurance} value={formatSats(p.insuranceAssets)} />
      <Stat label={c.unrealised} value={signedSats(p.unrealisedTraderPnl)} />
    </section>
  );
}

function PoolActions({ a, p, me, owner, signOk }: { a: PoolAddresses; p: PoolSnapshot; me: PoolAccountSnapshot; owner: Address; signOk: boolean }) {
  const { send, busy } = useTx();
  const [depIn, setDep] = useState("");
  const [wdIn, setWd] = useState("");
  const dep = parseInteger(depIn);
  const shares = wdIn.trim() === "" ? null : parseShares(wdIn, p.decimals);
  const can = signOk && busy === null;
  const needsApproval = dep !== null && dep > 0n && me.satsAllowance < dep;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4">
        <Stat label={c.shares} value={formatUnits(me.shares, p.decimals, { maxFraction: 8 })} testId="pool-my-shares" />
        <Stat label={c.yourValue} value={formatSats(sharesToSats(p, me.shares))} />
        <Stat label={perpsCopy.margin.wallet(p.satsSymbol)} value={formatSats(me.satsBalance)} testId="pool-wallet-sats" />
      </div>
      <div className="flex flex-col gap-2">
        <Field id="pool-deposit" label={`${c.deposit(p.satsSymbol)} (${perpsCopy.units.sats})`} help={c.depositHelp()} value={depIn} onChange={setDep} testId="pool-deposit" />
        {needsApproval ? (
          <Button
            data-testid="pool-approve"
            disabled={!can}
            onClick={() => dep && send(perpsCopy.margin.approve(p.satsSymbol), { address: p.sats, abi: erc20Abi, functionName: "approve", args: [a.pool, dep] })}
          >
            {perpsCopy.margin.approve(p.satsSymbol)}
          </Button>
        ) : (
          <Button
            variant="primary"
            data-testid="pool-deposit-submit"
            disabled={!can || !dep || dep > me.satsBalance}
            onClick={async () => {
              if (!dep) return;
              const r = await send(c.deposit(p.satsSymbol), { address: a.pool, abi: SablePoolAbi, functionName: "deposit", args: [dep, owner] });
              if (r.ok) setDep("");
            }}
          >
            {c.deposit(p.satsSymbol)}
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Field
          id="pool-withdraw"
          label={`${c.withdraw} (${c.shares})`}
          help={c.withdrawHelp(formatDuration(Number(p.lpCooldownSec)))}
          value={wdIn}
          onChange={setWd}
          inputMode="decimal"
          testId="pool-withdraw"
        />
        <Button
          data-testid="pool-withdraw-submit"
          disabled={!can || !shares || shares > me.shares}
          onClick={async () => {
            if (!shares) return;
            const r = await send(c.withdraw, { address: a.pool, abi: SablePoolAbi, functionName: "requestWithdrawal", args: [shares] });
            if (r.ok) setWd("");
          }}
        >
          {c.withdraw}
        </Button>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-medium text-bone">{c.queue}</h3>
        {me.requests.length === 0 ? (
          <p className="text-sm text-lichen">{c.queueEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="pool-queue">
            {me.requests.map((r) => {
              const unlocked = p.blockTimestamp >= r.unlockTime;
              return (
                <li key={r.id.toString()} className="flex flex-wrap items-center justify-between gap-2 rounded-field bg-peat px-3 py-2" data-testid={`pool-request-${r.id}`}>
                  <span className="text-[0.98rem] font-semibold text-bone tnum">
                    #{r.id.toString()}, {formatUnits(r.shares, p.decimals, { maxFraction: 8 })}, ≈ {formatSats(sharesToSats(p, r.shares))}
                  </span>
                  <span className="text-xs text-lichen" data-testid={`pool-request-state-${r.id}`}>
                    {unlocked ? c.unlocked : c.unlock(c.utc(new Date(Number(r.unlockTime) * 1000)))}
                  </span>
                  <span className="flex gap-2">
                    <Button size="sm" disabled={!can || !unlocked} data-testid={`pool-claim-${r.id}`} onClick={() => send(c.claim, { address: a.pool, abi: SablePoolAbi, functionName: "claimWithdrawal", args: [r.id] })}>
                      {c.claim}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={!can} onClick={() => send(c.cancel, { address: a.pool, abi: SablePoolAbi, functionName: "cancelWithdrawal", args: [r.id] })}>
                      {c.cancel}
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function parseShares(v: string, decimals: number): bigint | null {
  const s = v.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") return null;
  const [w = "0", f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function PoolHistory({ p }: { p: PoolSnapshot }) {
  const h = p.history;
  const empty = h.inflows.length === 0 && h.profitPaid === 0n && h.badDebt.requested === 0n;
  return (
    <section className="card p-5 md:p-6" aria-labelledby="pool-history" data-testid="pool-history">
      <h2 id="pool-history" className="font-display text-2xl text-bone">
        {c.history}
      </h2>
      <p className="mb-4 text-xs text-lichen">{c.historyPeriod(formatInteger(h.fromBlock), formatInteger(h.toBlock))}</p>
      {empty ? (
        <p className="text-lichen">{c.noHistory}</p>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2">
          {h.inflows.map((f) => (
            <div key={f.kind} className="rounded-field bg-peat px-4 py-3">
              <dt className="text-xs text-lichen">{c.inflowKinds[f.kind] ?? `#${f.kind}`}</dt>
              <dd className="text-[0.98rem] font-semibold text-bone tnum">
                <span className="block">
                  {formatSats(f.toLp)} {c.toLp}
                </span>
                <span className="block">
                  {formatSats(f.toInsurance)} {c.toInsurance}
                </span>
              </dd>
            </div>
          ))}
          <div className="rounded-field bg-peat px-4 py-3">
            <dt className="text-xs text-lichen">{c.profitPaid}</dt>
            <dd className="text-[0.98rem] font-semibold text-bone tnum">{formatSats(h.profitPaid)}</dd>
          </div>
          <div className="rounded-field bg-peat px-4 py-3">
            <dt className="text-xs text-lichen">{c.badDebt}</dt>
            <dd className="text-[0.98rem] font-semibold text-bone tnum">
              {formatSats(h.badDebt.requested)}
              <span className="block text-sm font-normal text-lichen">{c.badDebtSplit(formatSats(h.badDebt.fromInsurance), formatSats(h.badDebt.fromLp), formatSats(h.badDebt.uncovered))}</span>
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
