// The ONLY file in the keepers that knows SablePerps' ABI. SablePerps had no compiled artifact when this
// was written, so it uses the provisional PendingSablePerpsAbi (packages/abi/src/pending/perps.ts) built from
// the function names in spec section 7.4: executeOrder(id), liquidate(account, market), pokeFunding(market),
// event OrderRequested. When the contract lands, switch the import below to the generated SablePerpsAbi and
// adjust `decodePerpsLogs` to its event fields; nothing else in the keepers changes.
import { decodeEventLog, encodeFunctionData, type Address, type Hex, type Log } from "viem";
import { PendingSablePerpsAbi as PERPS_ABI } from "@sablehood/abi";

export const PERPS_ABI_SOURCE = "pending (packages/abi/src/pending/perps.ts)";
export const perpsErrorsAbi = PERPS_ABI.filter((x) => (x as { type: string }).type === "error");

export const encodeExecuteOrder = (id: bigint): Hex => encodeFunctionData({ abi: PERPS_ABI, functionName: "executeOrder", args: [id] });
export const encodeLiquidate = (account: Address, marketId: bigint): Hex =>
  encodeFunctionData({ abi: PERPS_ABI, functionName: "liquidate", args: [account, marketId] });
export const encodePokeFunding = (marketId: bigint): Hex => encodeFunctionData({ abi: PERPS_ABI, functionName: "pokeFunding", args: [marketId] });

export type PerpsEvent =
  | { kind: "OrderRequested"; id: bigint; marketId: bigint; requestTime: bigint }
  | { kind: "OrderExecuted"; id: bigint }
  | { kind: "OrderCancelled"; id: bigint }
  | { kind: "PositionUpdated"; account: Address; marketId: bigint; isLong: boolean; size: bigint; entryPrice: bigint; collateral: bigint }
  | { kind: "Liquidated"; account: Address; marketId: bigint }
  | { kind: "FundingUpdated"; marketId: bigint; timestamp: bigint };

/** Decode SablePerps logs into what the keeper needs; logs of other events are skipped. */
export function decodePerpsLogs(logs: readonly Pick<Log, "data" | "topics">[]): PerpsEvent[] {
  const out: PerpsEvent[] = [];
  for (const l of logs) {
    let ev;
    try {
      ev = decodeEventLog({ abi: PERPS_ABI, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
    } catch {
      continue;
    }
    const a = ev.args as Record<string, unknown>;
    switch (ev.eventName) {
      case "OrderRequested":
        out.push({ kind: "OrderRequested", id: a.id as bigint, marketId: a.marketId as bigint, requestTime: a.requestTime as bigint });
        break;
      case "OrderExecuted":
      case "OrderCancelled":
        out.push({ kind: ev.eventName, id: a.id as bigint });
        break;
      case "PositionUpdated":
        out.push({
          kind: "PositionUpdated",
          account: a.account as Address,
          marketId: a.marketId as bigint,
          isLong: a.isLong as boolean,
          size: a.size as bigint,
          entryPrice: a.entryPrice as bigint,
          collateral: a.collateral as bigint,
        });
        break;
      case "Liquidated":
        out.push({ kind: "Liquidated", account: a.account as Address, marketId: a.marketId as bigint });
        break;
      case "FundingUpdated":
        out.push({ kind: "FundingUpdated", marketId: a.marketId as bigint, timestamp: a.timestamp as bigint });
        break;
    }
  }
  return out;
}

