// viem implementation of KeeperReads (oracle, risk config and SablePerps use generated ABIs).
import { encodeFunctionData, type Address, type PublicClient } from "viem";
import { SableOracleAbi, SableRiskConfigAbi } from "@sablehood/abi";
import { PERPS_ABI } from "./perps-adapter";
import type { TxChain } from "@sablehood/relayer/tx";
import type { KeeperReads, MarketInfo } from "./keeper";

export const encodeUpdatePrice = (marketId: bigint) => encodeFunctionData({ abi: SableOracleAbi, functionName: "updatePrice", args: [marketId] });

export function viemKeeperReads(o: { client: PublicClient; perps: Address | null; oracle: Address | null; riskConfig: Address | null; txChain: TxChain; marketsTtlMs?: number }): KeeperReads {
  const { client, perps, oracle, riskConfig } = o;
  let cache: { at: number; markets: MarketInfo[] } | null = null;
  const ttl = o.marketsTtlMs ?? 60_000;
  const need = (a: Address | null, n: string): Address => {
    if (!a) throw new Error(`${n} not deployed`);
    return a;
  };
  return {
    async markets() {
      if (!riskConfig) return [];
      if (cache && Date.now() - cache.at < ttl) return cache.markets;
      const count = Number(await client.readContract({ address: riskConfig, abi: SableRiskConfigAbi, functionName: "marketCount" }));
      const markets: MarketInfo[] = [];
      for (let i = 0; i < count; i++) {
        const id = BigInt(i);
        const [params, inverse] = await Promise.all([
          client.readContract({ address: riskConfig, abi: SableRiskConfigAbi, functionName: "marketParams", args: [id] }),
          client.readContract({ address: riskConfig, abi: SableRiskConfigAbi, functionName: "isInverse", args: [id] }),
        ]);
        markets.push({ id, inverse, feeBps: params.feeBps, mmrBps: params.mmrBps });
      }
      cache = { at: Date.now(), markets };
      return markets;
    },
    async executionCheck(marketId, requestTime) {
      const [check] = await client.readContract({ address: need(oracle, "SableOracle"), abi: SableOracleAbi, functionName: "executionCheck", args: [marketId, requestTime] });
      return Number(check);
    },
    async price(marketId) {
      const pd = await client.readContract({ address: need(oracle, "SableOracle"), abi: SableOracleAbi, functionName: "getPrice", args: [marketId] });
      return { price: pd.price, status: Number(pd.status), liquidationsAllowed: pd.liquidationsAllowed };
    },
    async storedStatus(marketId) {
      const st = await client.readContract({ address: need(oracle, "SableOracle"), abi: SableOracleAbi, functionName: "state", args: [marketId] });
      return Number(st.lastStatus);
    },
    async position(account, marketId) {
      const [size, entry, collateral, , , , isLong] = await client.readContract({ address: need(perps, "SablePerps"), abi: PERPS_ABI, functionName: "positions", args: [account, marketId] });
      return { isLong, size, entryPrice: entry, collateral };
    },
    async lastAccrual(marketId) {
      const [, , lastAccrual] = await client.readContract({ address: need(perps, "SablePerps"), abi: PERPS_ABI, functionName: "markets", args: [marketId] });
      return Number(lastAccrual);
    },
    simulate: (req) => o.txChain.simulate(req),
  };
}
