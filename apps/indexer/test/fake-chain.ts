// Test-only fake chain: a list of blocks with logs that can be reorganised.
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex, type Abi, type Hex } from "viem";
import type { ChainSource, RawLog } from "../src/engine";

export interface FakeBlock {
  number: number;
  hash: string;
  time: number;
  logs: Omit<RawLog, "blockNumber" | "blockHash">[];
}

export class FakeChain implements ChainSource {
  blocks: FakeBlock[] = [];
  private salt = 0;

  constructor(length: number) {
    for (let i = 0; i <= length; i++) this.blocks.push(this.mk(i, []));
  }

  private mk(number: number, logs: FakeBlock["logs"]): FakeBlock {
    return { number, hash: keccak256(toHex(`blk:${number}:${this.salt}`)), time: 1_700_000_000 + number * 2, logs };
  }

  /** Append a block holding `logs`. */
  mine(logs: FakeBlock["logs"] = []): number {
    const n = this.blocks.length;
    this.blocks.push(this.mk(n, logs.map((l, i) => ({ ...l, logIndex: i }))));
    return n;
  }

  /** Replace every block from `fromBlock` with fresh (different-hash) blocks carrying `newLogs[i]`. */
  reorg(fromBlock: number, newLogs: FakeBlock["logs"][]): void {
    this.salt++;
    this.blocks = this.blocks.slice(0, fromBlock);
    for (const logs of newLogs) this.mine(logs);
  }

  async head() {
    return this.blocks.length - 1;
  }
  async blockHash(n: number) {
    return this.blocks[n]?.hash ?? null;
  }
  async blockTime(n: number) {
    return this.blocks[n]!.time;
  }
  async logs(addresses: string[], from: number, to: number): Promise<RawLog[]> {
    const set = new Set(addresses.map((a) => a.toLowerCase()));
    return this.blocks
      .slice(from, to + 1)
      .flatMap((b) => b.logs.map((l) => ({ ...l, blockNumber: b.number, blockHash: b.hash })))
      .filter((l) => set.has(l.address.toLowerCase()));
  }
}

let txn = 0;
/** Encode one event log of `abi` (any name) with named args. */
export function eventLog(address: string, abi: Abi, eventName: string, args: Record<string, unknown>): FakeBlock["logs"][number] {
  const ev = abi.find((x) => x.type === "event" && x.name === eventName) as Extract<Abi[number], { type: "event" }>;
  if (!ev) throw new Error(`no event ${eventName}`);
  const topics = encodeEventTopics({ abi: [ev], eventName, args: args as never }) as Hex[];
  const nonIndexed = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed, nonIndexed.map((i) => args[i.name!]) as never);
  return { address, topics, data, transactionHash: keccak256(toHex(`tx:${txn++}`)), logIndex: 0 };
}
