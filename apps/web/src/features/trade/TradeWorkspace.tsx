"use client";

import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { perpsCopy } from "@/config";
import { LinkButton } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { activeChainConfig } from "@/lib/chains";
import type { Deployment } from "@/lib/deployments";
import { collateralMatches, perpsAddresses, TRADE_CONTRACT_NAMES, type Address, type PerpsAddresses } from "@/lib/perps/addresses";
import { canSign, useDualRead, valueOf } from "@/lib/perps/hooks";
import { configuredMarkets, marketBlock } from "@/lib/perps/policy";
import { readAccount, readTrade } from "@/lib/perps/reads";
import { MarginPanel } from "./MarginPanel";
import { MarketList, MarketPanel } from "./MarketPanel";
import { OrderTicket } from "./OrderTicket";
import { OrdersPanel } from "./OrdersPanel";
import { PositionsPanel } from "./PositionsPanel";
import { ReadStatus } from "./parts";

/** Contracts this workspace reads (names as written in deployments/<chainId>.json). */
export const TRADE_CONTRACTS = [...TRADE_CONTRACT_NAMES];

export interface TradeWorkspaceProps {
  /** Parsed deployments/<chainId>.json for the active chain, or null when none is bundled. */
  deployment: Deployment | null;
}

/** Live trade screen: markets and oracle states, order ticket, margin, positions and orders. */
export function TradeWorkspace({ deployment }: TradeWorkspaceProps) {
  const a = useMemo(() => perpsAddresses(deployment), [deployment]);
  if (!a) return <NotDeployed contracts={TRADE_CONTRACTS} />;
  return <TradeLive a={a} />;
}

function TradeLive({ a }: { a: PerpsAddresses }) {
  const { address } = useAccount();
  const trade = useDualRead(["trade", a.perps], (c, b) => readTrade(c, a, b));
  const t = valueOf(trade.data);
  const sats = t?.globals.sats ?? null;
  const count = t?.markets.length ?? 0;
  const acct = useDualRead(
    ["account", a.perps, address ?? "", sats ?? "", String(count)],
    (c, b) => readAccount(c, a, sats!, count, address as Address, b),
    !!address && !!sats,
  );
  const account = valueOf(acct.data);
  const sameCollateral = collateralMatches(a.collateral, sats);
  const signOk = canSign(trade.data) && !!address && canSign(acct.data) && sameCollateral;

  const cfg = useMemo(() => configuredMarkets(activeChainConfig.id), []);
  const blocks = useMemo(
    () => (t ? t.markets.map((m) => marketBlock(m, cfg.find((c) => c.id === m.name))) : []),
    [t, cfg],
  );
  const [sel, setSel] = useState(0);
  const market = t?.markets[sel] ?? t?.markets[0] ?? null;
  const btcUsd = t?.markets.find((m) => m.inverse && m.name === "BTC-USD")?.price.price ?? null;

  return (
    <div className="flex flex-col gap-6" data-testid="trade-workspace">
      <ReadStatus r={trade.data} testId="trade-read" />
      {!sameCollateral && sats && a.collateral && (
        <Callout tone="danger">{perpsCopy.margin.collateralMismatch(sats, a.collateral)}</Callout>
      )}
      {t && t.markets.length === 0 && (
        <section className="card flex flex-col items-start gap-3 p-6 md:p-8" data-testid="trade-no-market">
          <h2 className="font-display text-2xl text-bone">{perpsCopy.trade.noMarkets}</h2>
          <p className="max-w-prose text-lichen">{perpsCopy.trade.noMarketsBody}</p>
          <LinkButton href="/pool" size="sm">
            {perpsCopy.trade.noMarketsPool}
          </LinkButton>
        </section>
      )}
      {t && market && (
        <>
          <MarketList markets={t.markets} blocks={blocks} selected={market.id} onSelect={setSel} />
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
            <MarketPanel m={market} block={blocks[market.id] ?? null} now={t.blockTimestamp} btcUsd={btcUsd} />
            <OrderTicket
              a={a}
              m={market}
              g={t.globals}
              block={blocks[market.id] ?? null}
              account={account}
              connected={!!address}
              signOk={signOk}
              btcUsd={btcUsd}
            />
          </div>
          {address && <ReadStatus r={acct.data} testId="account-read" />}
          {address && account && (
            <>
              <PositionsPanel a={a} t={t} account={account} signOk={signOk} btcUsd={btcUsd} />
              <OrdersPanel a={a} t={t} account={account} signOk={signOk} />
              <MarginPanel a={a} sats={t.globals.sats} symbol={t.globals.satsSymbol} account={account} owner={address} signOk={signOk} />
            </>
          )}
        </>
      )}
    </div>
  );
}
