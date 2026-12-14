// viem-backed ChainSource.
import type { PublicClient } from "viem";
import type { ChainSource, RawLog } from "./engine";

export function viemChainSource(client: PublicClient): ChainSource {
  const times = new Map<number, number>();
  return {
    head: async () => Number(await client.getBlockNumber({ cacheTime: 0 })),
    blockHash: async (n) => {
      try {
        const b = await client.getBlock({ blockNumber: BigInt(n) });
        return b.hash ? b.hash.toLowerCase() : null;
      } catch (e) {
        if (e instanceof Error && /not found|could not be found/i.test(e.message)) return null;
        throw e;
      }
    },
    blockTime: async (n) => {
      const hit = times.get(n);
      if (hit !== undefined) return hit;
      const b = await client.getBlock({ blockNumber: BigInt(n) });
      const t = Number(b.timestamp);
      if (times.size > 10_000) times.clear();
      times.set(n, t);
      return t;
    },
    logs: async (addresses, from, to) => {
      if (!addresses.length) return [];
      const logs = await client.getLogs({ address: addresses as `0x${string}`[], fromBlock: BigInt(from), toBlock: BigInt(to) });
      return logs
        .filter((l) => !l.removed)
        .map(
          (l): RawLog => ({
            address: l.address,
            blockNumber: Number(l.blockNumber),
            blockHash: l.blockHash!,
            transactionHash: l.transactionHash!,
            logIndex: l.logIndex!,
            topics: l.topics,
            data: l.data,
          }),
        );
    },
  };
}
