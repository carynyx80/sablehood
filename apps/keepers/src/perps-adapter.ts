// The ONLY file in the keepers that knows SablePerps' ABI. It uses the generated SablePerpsAbi
// (packages/abi/src/generated, built from packages/contracts/src/perps/SablePerps.sol).
//
// Calls: executeOrder(id), liquidate(account, market), pokeFunding(market). Reads: orders(id) is not needed
// (requestTime is the block timestamp of the OrderRequested log: requestOrder stores uint64(block.timestamp)),
// positions(account, market) for positions first seen through an Increased/Decreased event, and
// markets(m).lastAccrual for the funding cadence (FundingUpdated carries no timestamp and is not emitted when
// the market was already accrued in the same block).
//
// Expired orders: SablePerps.executeOrder calls oracle.executionCheck(market, requestTime) and on Expired
// cancels the order (OrderCancelled reason Expired, collateral refunded, execution fee to the keeper) instead
// of reverting, so the keeper triggers expiry with the same executeOrder call.
import { decodeEventLog, encodeFunctionData, toEventSelector, type AbiEvent, type Address, type Hex, type Log } from "viem";
import { SablePerpsAbi as PERPS_ABI } from "@sablehood/abi";

export const PERPS_ABI_SOURCE = "generated (packages/abi/src/generated/SablePerps.ts)";
export const perpsErrorsAbi = PERPS_ABI.filter((x) => (x as { type: string }).type === "error");
export { PERPS_ABI };

export const encodeExecuteOrder = (id: bigint): Hex => encodeFunctionData({ abi: PERPS_ABI, functionName: "executeOrder", args: [id] });
export const encodeLiquidate = (account: Address, marketId: bigint): Hex =>
  encodeFunctionData({ abi: PERPS_ABI, functionName: "liquidate", args: [account, marketId] });
export const encodePokeFunding = (marketId: bigint): Hex => encodeFunctionData({ abi: PERPS_ABI, functionName: "pokeFunding", args: [marketId] });

/** topic0 of OrderRequested: the caller resolves the block timestamps of these logs (= the order's requestTime). */
export const ORDER_REQUESTED_TOPIC = toEventSelector(PERPS_ABI.find((x) => x.type === "event" && x.name === "OrderRequested") as AbiEvent);

export type PerpsEvent =
  | { kind: "OrderRequested"; id: bigint; marketId: bigint; requestTime: bigint }
  | { kind: "OrderExecuted"; id: bigint }
  | { kind: "OrderCancelled"; id: bigint }
  /** full position state after open/increase */
  | { kind: "PositionSet"; account: Address; marketId: bigint; isLong: boolean | null; size: bigint; entryPrice: bigint; collateral: bigint }
  /** partial close: entry unchanged */
  | { kind: "PositionReduced"; account: Address; marketId: bigint; size: bigint; collateral: bigint }
  /** closed or liquidated: the position is gone */
  | { kind: "PositionGone"; account: Address; marketId: bigint; liquidated: boolean };

type PerpsLog = Pick<Log, "data" | "topics" | "blockNumber">;

/**
 * Decode SablePerps logs into what the keeper needs; logs of other events are skipped. `blockTime` returns the
 * timestamp of a block that holds an OrderRequested log (see ORDER_REQUESTED_TOPIC).
 */
export function decodePerpsLogs(logs: readonly PerpsLog[], blockTime: (blockNumber: bigint) => bigint): PerpsEvent[] {
  const out: PerpsEvent[] = [];
  for (const l of logs) {
    let ev;
    try {
      ev = decodeEventLog({ abi: PERPS_ABI, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
    } catch {
      continue;
    }
    switch (ev.eventName) {
      case "OrderRequested": {
        if (l.blockNumber === null) throw new Error("OrderRequested log without a block number");
        out.push({ kind: "OrderRequested", id: ev.args.id, marketId: ev.args.market, requestTime: blockTime(l.blockNumber) });
        break;
      }
      case "OrderExecuted":
      case "OrderCancelled":
        out.push({ kind: ev.eventName, id: ev.args.id });
        break;
      case "PositionOpened": {
        const a = ev.args;
        out.push({ kind: "PositionSet", account: a.account, marketId: a.market, isLong: a.isLong, size: a.size, entryPrice: a.entry, collateral: a.collateral });
        break;
      }
      case "PositionIncreased": {
        const a = ev.args;
        out.push({ kind: "PositionSet", account: a.account, marketId: a.market, isLong: null, size: a.size, entryPrice: a.entry, collateral: a.collateral });
        break;
      }
      case "PositionDecreased": {
        const a = ev.args;
        out.push({ kind: "PositionReduced", account: a.account, marketId: a.market, size: a.size, collateral: a.collateral });
        break;
      }
      case "PositionClosed":
        out.push({ kind: "PositionGone", account: ev.args.account, marketId: ev.args.market, liquidated: false });
        break;
      case "Liquidated":
        out.push({ kind: "PositionGone", account: ev.args.account, marketId: ev.args.market, liquidated: true });
        break;
    }
  }
  return out;
}
