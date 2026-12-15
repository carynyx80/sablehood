"use client";

import { useAccount, useBalance, useReadContracts } from "wagmi";
import { TOKENS, copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { formatUnits } from "@/lib/format";
import { erc20Abi } from "@/lib/spot/quote";
import { Callout } from "../ui/Callout";
import { Skeleton } from "../ui/Skeleton";
import { WalletButton } from "../shell/WalletButton";

// Only verified token addresses are read (V2); decimals always come from the chain.
const verified = (TOKENS[activeChainConfig.id] ?? []).filter((t) => t.address.verified);

export function WalletBalances() {
  const { address, isConnected } = useAccount();
  const native = useBalance({ address, chainId: activeChainConfig.id, query: { enabled: !!address } });
  const reads = useReadContracts({
    allowFailure: true,
    contracts: verified.flatMap((t) => [
      { address: t.address.value, abi: erc20Abi, functionName: "balanceOf" as const, args: [address!] as const, chainId: activeChainConfig.id },
      { address: t.address.value, abi: erc20Abi, functionName: "decimals" as const, chainId: activeChainConfig.id },
    ]),
    query: { enabled: !!address && verified.length > 0 },
  });

  if (!isConnected) {
    return (
      <div className="card flex flex-col items-start gap-4 p-6">
        <p className="text-ash">{copy.portfolio.connect}</p>
        <WalletButton />
      </div>
    );
  }
  return (
    <div className="card overflow-hidden">
      <ul className="divide-y divide-seam">
        <li className="flex items-center justify-between px-5 py-4">
          <span className="font-semibold text-bone">{copy.portfolio.native}</span>
          {native.data ? (
            <span className="text-bone tnum">{formatUnits(native.data.value, native.data.decimals, { maxFraction: 6 })}</span>
          ) : native.isError ? (
            <span className="text-sm text-ash">{copy.scan.sources.unavailable}</span>
          ) : (
            <Skeleton className="h-5 w-24" />
          )}
        </li>
        {verified.map((t, i) => {
          const bal = reads.data?.[i * 2];
          const dec = reads.data?.[i * 2 + 1];
          return (
            <li key={t.symbol} className="flex items-center justify-between px-5 py-4">
              <span className="font-semibold text-bone">{t.symbol}</span>
              {bal?.status === "success" && dec?.status === "success" ? (
                <span className="text-bone tnum">{formatUnits(bal.result as bigint, Number(dec.result), { maxFraction: 6 })}</span>
              ) : (
                <Skeleton className="h-5 w-24" />
              )}
            </li>
          );
        })}
      </ul>
      {verified.length === 0 && (
        <div className="border-t border-seam p-5">
          <Callout tone="info">{copy.portfolio.tokensUnverified}</Callout>
        </div>
      )}
    </div>
  );
}
