"use client";

import { SablePerpsAbi } from "@sablehood/abi";
import { useState } from "react";
import { erc20Abi } from "viem";
import { perpsCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { formatInteger, formatSats } from "@/lib/format";
import type { Address, PerpsAddresses } from "@/lib/perps/addresses";
import { useTx } from "@/lib/perps/hooks";
import type { AccountSnapshot } from "@/lib/perps/reads";
import { KeyWithdraw } from "./KeyWithdraw";
import { Field, Stat, parseInteger } from "./parts";

const c = perpsCopy.margin;
const ZERO_ROOT = `0x${"00".repeat(32)}`;
const isAddress = (v: string): v is Address => /^0x[0-9a-fA-F]{40}$/.test(v.trim());

export function MarginPanel({
  a,
  sats,
  symbol,
  account,
  owner,
  signOk,
}: {
  a: PerpsAddresses;
  sats: Address;
  /** The collateral token's symbol, read from chain (cbBTC on mainnet). */
  symbol: string;
  account: AccountSnapshot;
  owner: Address;
  signOk: boolean;
}) {
  const { send, busy } = useTx();
  const [depIn, setDep] = useState("");
  const [wdIn, setWd] = useState("");
  const [toIn, setTo] = useState<string>(owner);
  const dep = parseInteger(depIn);
  const wd = parseInteger(wdIn);
  const quantum = account.root !== ZERO_ROOT;
  const can = signOk && busy === null && !account.closed;
  const needsApproval = dep !== null && dep > 0n && account.satsAllowance < dep;

  return (
    <section className="card flex flex-col gap-5 p-5 md:p-6" aria-labelledby="margin-title" data-testid="margin">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="margin-title" className="font-display text-2xl text-bone">
          {c.title}
        </h2>
        <Badge tone={quantum ? "frost" : "neutral"} dot>
          {c.quantum}
        </Badge>
      </header>
      {account.closed && <Callout tone="danger">{c.closed}</Callout>}
      <div className="grid grid-cols-2 gap-4">
        <Stat label={c.free} value={formatSats(account.freeCollateral)} testId="free-margin" />
        <Stat label={c.wallet(symbol)} value={formatSats(account.satsBalance)} testId="wallet-sats" />
      </div>
      <p className="text-sm text-ash" data-testid="quantum-state">
        {quantum ? c.quantumOn(formatInteger(account.usedCount)) : c.quantumOff}
      </p>

      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Field id="margin-deposit" label={`${c.deposit} · ${c.amount}`} value={depIn} onChange={setDep} testId="margin-deposit" />
          {needsApproval ? (
            <Button
              data-testid="margin-approve"
              disabled={!can}
              onClick={() => dep && send(c.approve(symbol), { address: sats, abi: erc20Abi, functionName: "approve", args: [a.perps, dep] })}
            >
              {c.approve(symbol)}
            </Button>
          ) : (
            <Button
              variant="primary"
              data-testid="margin-deposit-submit"
              disabled={!can || !dep || dep > account.satsBalance}
              onClick={async () => {
                if (!dep) return;
                const r = await send(c.deposit, { address: a.perps, abi: SablePerpsAbi, functionName: "depositCollateral", args: [dep] });
                if (r.ok) setDep("");
              }}
            >
              {c.deposit}
            </Button>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Field id="margin-withdraw" label={`${c.withdraw} · ${c.amount}`} value={wdIn} onChange={setWd} testId="margin-withdraw" />
          <Field id="margin-to" label={c.to} value={toIn} onChange={setTo} inputMode="text" testId="margin-to" />
          {quantum ? (
            <p className="text-sm text-ash">{c.walletOnlyBlocked}</p>
          ) : (
            <Button
              data-testid="margin-withdraw-submit"
              disabled={!can || !wd || wd > account.freeCollateral || !isAddress(toIn)}
              onClick={async () => {
                if (!wd || !isAddress(toIn)) return;
                const r = await send(c.withdraw, {
                  address: a.perps,
                  abi: SablePerpsAbi,
                  functionName: "withdrawCollateral",
                  args: [toIn.trim() as Address, wd],
                });
                if (r.ok) setWd("");
              }}
            >
              {c.withdraw}
            </Button>
          )}
        </div>
      </div>
      {quantum && (
        <KeyWithdraw
          a={a}
          sats={sats}
          owner={owner}
          root={account.root}
          amount={wd}
          to={isAddress(toIn) ? (toIn.trim() as Address) : null}
          free={account.freeCollateral}
          signOk={signOk && !account.closed}
        />
      )}
      {quantum && <p className="text-xs text-ash">{c.exitNote}</p>}
    </section>
  );
}
