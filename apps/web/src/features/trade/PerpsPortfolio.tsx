"use client";

import { useMemo } from "react";
import { useAccount } from "wagmi";
import { copy, perpsCopy } from "@/config";
import { LinkButton } from "@/components/ui/Button";
import { ConnectPrompt } from "@/components/ui/ConnectPrompt";
import { NotDeployed } from "@/components/ui/NotDeployed";
import type { Deployment } from "@/lib/deployments";
import { formatSats, formatUnits } from "@/lib/format";
import { perpsAddresses, poolAddresses, TRADE_CONTRACT_NAMES, type Address } from "@/lib/perps/addresses";
import { satsToUsd } from "@/lib/perps/format";
import { useDualRead, valueOf } from "@/lib/perps/hooks";
import { readAccount, readPool, readPoolAccount, readTrade } from "@/lib/perps/reads";
import { sharesToSats } from "@/features/pool/PoolWorkspace";
import { ReadStatus, Stat } from "./parts";

const c = perpsCopy.portfolio;

/** The perps parts of /portfolio: margin account and pool shares, in sats with USD secondary. */
export function PerpsPortfolio({ deployment }: { deployment: Deployment | null }) {
  const a = useMemo(() => perpsAddresses(deployment), [deployment]);
  const pa = useMemo(() => poolAddresses(deployment), [deployment]);
  const { address } = useAccount();
  const trade = useDualRead(["trade", a?.perps ?? ""], (cl, b) => readTrade(cl, a!, b), !!a);
  const t = valueOf(trade.data);
  const sats = t?.globals.sats ?? null;
  const count = t?.markets.length ?? 0;
  const acct = useDualRead(
    ["account", a?.perps ?? "", address ?? "", sats ?? "", String(count)],
    (cl, b) => readAccount(cl, a!, sats!, count, address as Address, b),
    !!a && !!address && !!sats,
  );
  const pool = useDualRead(["pool", pa?.pool ?? ""], (cl, b) => readPool(cl, pa!, b), !!pa);
  const p = valueOf(pool.data);
  const lp = useDualRead(
    ["pool-account", pa?.pool ?? "", address ?? "", p?.sats ?? ""],
    (cl, b) => readPoolAccount(cl, pa!, p!.sats, address as Address, b),
    !!pa && !!address && !!p,
  );
  if (!a || !pa) return <NotDeployed contracts={[...TRADE_CONTRACT_NAMES]} />;
  if (!address) return <ConnectPrompt>{copy.portfolio.connect}</ConnectPrompt>;
  const me = valueOf(acct.data);
  const mine = valueOf(lp.data);
  const btcUsd = t?.markets.find((m) => m.inverse && m.name === "BTC-USD")?.price.price ?? null;
  const inPositions = me ? me.positions.reduce((n, x) => n + x.collateral, 0n) : 0n;
  const pending = me ? me.orders.filter((o) => o.outcome.state === "pending").length : 0;
  return (
    <div className="grid gap-6 md:grid-cols-2" data-testid="perps-portfolio">
      <section className="card flex flex-col gap-4 p-5 md:p-6" aria-labelledby="pf-margin">
        <h3 id="pf-margin" className="font-display text-2xl text-bone">
          {c.margin}
        </h3>
        <ReadStatus r={acct.data} />
        {me && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Stat label={c.freeMargin} value={formatSats(me.freeCollateral)} sub={satsToUsd(me.freeCollateral, btcUsd) ?? undefined} testId="pf-free" />
              <Stat label={c.inPositions} value={formatSats(inPositions)} sub={satsToUsd(inPositions, btcUsd) ?? undefined} />
            </div>
            <p className="text-sm text-lichen">
              {c.openPositions(me.positions.length)}, {c.pendingOrders(pending)}
            </p>
          </>
        )}
        <LinkButton href="/trade" size="sm">
          {c.openTrade}
        </LinkButton>
      </section>
      <section className="card flex flex-col gap-4 p-5 md:p-6" aria-labelledby="pf-lp">
        <h3 id="pf-lp" className="font-display text-2xl text-bone">
          {c.lp}
        </h3>
        <ReadStatus r={lp.data} />
        {p && mine && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Stat label={perpsCopy.pool.shares} value={formatUnits(mine.shares, p.decimals, { maxFraction: 8 })} testId="pf-shares" />
              <Stat label={c.lpValue} value={formatSats(sharesToSats(p, mine.shares))} sub={satsToUsd(sharesToSats(p, mine.shares), btcUsd) ?? undefined} />
            </div>
            <p className="text-sm text-lichen">{c.pendingWithdrawals(mine.requests.length)}</p>
          </>
        )}
        <LinkButton href="/pool" size="sm">
          {c.openPool}
        </LinkButton>
      </section>
    </div>
  );
}
