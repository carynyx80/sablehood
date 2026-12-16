"use client";

import { SableStakingAbi, SableTokenAbi } from "@sablehood/abi";
import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { perpsCopy } from "@/config";
import { WalletButton } from "@/components/shell/WalletButton";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { Field, ReadStatus, Stat } from "@/features/trade/parts";
import { explorerAddressUrl } from "@/lib/chains";
import type { Deployment } from "@/lib/deployments";
import { env } from "@/lib/env";
import { formatDuration, formatInteger, formatSats, formatUnits, parseUnits } from "@/lib/format";
import { canSign, useDualRead, useTx, valueOf } from "@/lib/perps/hooks";
import { readStake, readStakeAccount, type StakeAccount, type StakeAddresses, type StakeSnapshot } from "./reads";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const STAKE_CONTRACTS = ["SableStaking", "SableBuyback", "SableFeeRouter"];

export interface StakeWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

const c = perpsCopy.stake;
type Address = `0x${string}`;

/** Stake, unstake and claim on SableStaking; realised distributions and buybacks from chain events. */
export function StakeWorkspace({ deployment }: StakeWorkspaceProps) {
  const a = useMemo<StakeAddresses | null>(() => {
    const staking = deployment?.contracts.SableStaking;
    const token = env.NEXT_PUBLIC_TOKEN_ADDRESS as Address | undefined;
    if (!staking || !token) return null;
    const b = staking.block && /^\d+$/.test(staking.block) ? BigInt(staking.block) : 0n;
    return { staking: staking.address, buyback: deployment?.contracts.SableBuyback?.address ?? null, token, fromBlock: b };
  }, [deployment]);
  if (!a) return <NotDeployed contracts={["SableStaking"]} />;
  return <StakeLive a={a} />;
}

function StakeLive({ a }: { a: StakeAddresses }) {
  const { address } = useAccount();
  const snap = useDualRead(["stake", a.staking], (cl, b) => readStake(cl, a, b));
  const s = valueOf(snap.data);
  const acct = useDualRead(["stake-account", a.staking, address ?? ""], (cl, b) => readStakeAccount(cl, a, address as Address, b), !!address);
  const me = valueOf(acct.data);
  const tokenOk = s ? s.stakeToken.toLowerCase() === a.token.toLowerCase() : false;
  const signOk = canSign(snap.data) && canSign(acct.data) && tokenOk;

  return (
    <div className="flex flex-col gap-6" data-testid="stake-workspace">
      <ReadStatus r={snap.data} testId="stake-read" />
      {s && !tokenOk && (
        <div data-testid="stake-token-mismatch">
          <Callout tone="danger">{c.tokenMismatch}</Callout>
        </div>
      )}
      {s && (
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="stake-you">
            <h2 id="stake-you" className="font-display text-2xl text-bone">
              {c.yours}
            </h2>
            <Stat label={c.total} value={`${formatUnits(s.totalStaked, s.tokenDecimals, { maxFraction: 4 })} ${s.tokenSymbol}`} testId="stake-total" />
            {!address ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-lichen">{c.connect}</p>
                <WalletButton />
              </div>
            ) : (
              <>
                <ReadStatus r={acct.data} testId="stake-account-read" />
                {me && <StakeActions a={a} s={s} me={me} owner={address} signOk={signOk} />}
              </>
            )}
          </section>
          <StakeHistory s={s} hasBuyback={a.buyback !== null} />
        </div>
      )}
    </div>
  );
}

function StakeActions({ a, s, me, owner, signOk }: { a: StakeAddresses; s: StakeSnapshot; me: StakeAccount; owner: Address; signOk: boolean }) {
  const { send, busy } = useTx();
  const [stakeIn, setStake] = useState("");
  const [unIn, setUn] = useState("");
  const amt = parseUnits(stakeIn, s.tokenDecimals);
  const un = parseUnits(unIn, s.tokenDecimals);
  const can = signOk && busy === null;
  const fmt = (v: bigint) => `${formatUnits(v, s.tokenDecimals, { maxFraction: 4 })} ${s.tokenSymbol}`;
  const unlocked = me.pending.amount > 0n && s.blockTimestamp >= me.pending.unlockAt;
  const needsApproval = amt !== null && amt > 0n && me.allowance < amt;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4">
        <Stat label={c.yours} value={fmt(me.staked)} testId="stake-mine" />
        <Stat label={c.wallet} value={fmt(me.balance)} testId="stake-wallet" />
        <Stat label={c.earned} value={formatSats(me.earned)} testId="stake-earned" />
        <Stat
          label={c.pending}
          value={fmt(me.pending.amount)}
          sub={me.pending.amount > 0n ? perpsCopy.pool.utc(new Date(Number(me.pending.unlockAt) * 1000)) : undefined}
          testId="stake-pending"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Field id="stake-amount" label={c.stakeAmount} value={stakeIn} onChange={setStake} inputMode="decimal" suffix={s.tokenSymbol} testId="stake-amount" />
        {needsApproval ? (
          <Button data-testid="stake-approve" disabled={!can} onClick={() => amt && send(c.approve, { address: a.token, abi: SableTokenAbi, functionName: "approve", args: [a.staking, amt] })}>
            {c.approve}
          </Button>
        ) : (
          <Button
            variant="primary"
            data-testid="stake-submit"
            disabled={!can || !amt || amt > me.balance}
            onClick={async () => {
              if (!amt) return;
              const r = await send(c.stake, { address: a.staking, abi: SableStakingAbi, functionName: "stake", args: [amt] });
              if (r.ok) setStake("");
            }}
          >
            {c.stake}
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Field
          id="unstake-amount"
          label={c.unstakeAmount}
          help={c.unstakeHelp(formatDuration(Number(s.cooldownSec)))}
          value={unIn}
          onChange={setUn}
          inputMode="decimal"
          suffix={s.tokenSymbol}
          testId="unstake-amount"
        />
        <Button
          data-testid="unstake-submit"
          disabled={!can || !un || un > me.staked}
          onClick={async () => {
            if (!un) return;
            const r = await send(c.requestUnstake, { address: a.staking, abi: SableStakingAbi, functionName: "requestUnstake", args: [un] });
            if (r.ok) setUn("");
          }}
        >
          {c.requestUnstake}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button data-testid="stake-withdraw" disabled={!can || !unlocked} onClick={() => send(c.withdraw, { address: a.staking, abi: SableStakingAbi, functionName: "withdraw" })}>
          {c.withdraw}
        </Button>
        <Button data-testid="stake-claim" disabled={!can || me.earned === 0n} onClick={() => send(c.claim, { address: a.staking, abi: SableStakingAbi, functionName: "claim", args: [owner] })}>
          {c.claim}
        </Button>
      </div>
    </div>
  );
}

function StakeHistory({ s, hasBuyback }: { s: StakeSnapshot; hasBuyback: boolean }) {
  return (
    <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="stake-history">
      <div>
        <h2 id="stake-history" className="font-display text-2xl text-bone">
          {c.distributions}
        </h2>
        <p className="mt-1 text-xs text-lichen">{c.distributionsHelp}</p>
      </div>
      {s.distributions.length === 0 ? (
        <p className="text-lichen" data-testid="stake-no-distributions">
          {c.noDistributions}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="stake-distributions">
          {s.distributions.map((d) => (
            <li key={d.tx} className="flex justify-between gap-2 text-sm tnum">
              <span className="text-bone">{formatSats(d.amount)}</span>
              <span className="text-lichen">#{formatInteger(d.blockNumber)}</span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <h3 className="mb-2 font-medium text-bone">{c.buybacks}</h3>
        {!hasBuyback ? (
          <p className="text-sm text-lichen">{c.buybacksNotDeployed}</p>
        ) : !s.buybacks || s.buybacks.length === 0 ? (
          <p className="text-sm text-lichen">{c.buybacksNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {s.buybacks.map((b) => (
              <li key={b.tx} className="flex justify-between gap-2 text-sm tnum">
                <span className="text-bone">
                  {formatSats(b.satsIn)} → {formatUnits(b.burned, s.tokenDecimals, { maxFraction: 4 })} {s.tokenSymbol} {c.burned}
                </span>
                <span className="text-lichen">#{formatInteger(b.blockNumber)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <a href={explorerAddressUrl(s.stakeToken)} target="_blank" rel="noreferrer noopener" className="text-xs text-bone underline decoration-gild underline-offset-4">
        {s.tokenSymbol}
      </a>
    </section>
  );
}
